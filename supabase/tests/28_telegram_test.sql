-- =============================================================================
-- Tests LOT 28 — Alertes SOS au parent par Telegram (Bot API officielle, gratuite).
--   A  jeton du bot en ÉCRITURE SEULE (adulte qui gère la famille, chiffré au repos,
--      illisible par tout client, journal sans le jeton), textes 2026-12-12 exigés,
--      nom du bot par getMe (requête signée v2) ;
--   B  liaison SANS webhook : lien t.me à code à USAGE UNIQUE (10 min, empreinte
--      seulement), « Vérifier » → job getUpdates, chat_id chiffré, réponse effacée,
--      code expiré / déjà utilisé refusé, révocation (« Retirer ») ;
--   C  SOS par Telegram : CONTENU MINIMAL retiré dès la base, signature, reprises
--      (429 retry_after), jeton refusé, bot bloqué, essai, plafonds, ce que lit l'enfant ;
--   D  textes à trois niveaux : la nouvelle attestation ne bloque QUE Telegram ;
--   E  sonde, coffre Supabase Vault (bouchon), départ d'un adulte, nettoyage.
-- Lancé par run.sh après la section LOT 26 (réutilise t.act / t.ok / t.err /
-- t.leftovers / t.relay_* des lots 14, 20 et 26) ; crée ses propres acteurs.
-- pg_net est un BOUCHON (stubs.sql) : les tests écrivent les réponses de sos-relay.
-- Données fictives : famille « DURAND 28 » (Léa), jeton de bot FICTIF.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set P   '28000000-0000-0000-0000-000000000011'
\set P2  '28000000-0000-0000-0000-000000000012'
\set PX  '28000000-0000-0000-0000-000000000013'
\set AL  '28000000-0000-0000-0000-000000000014'
\set PG  '28000000-0000-0000-0000-000000000015'
\set TOKEN  '7000000001:AAFictifFictifFictifFictifFictif_L28x'
\set TOKEN2 '7000000001:AANouveauJetonMemeBotFictifFictif_L28'
\set TOKEN3 '7000000999:AAAutreBotFictifFictifFictifFictif_L28'
\set CHAT  '424242001'
\set CHAT2 '424242002'

-- Signature v2 attendue (même chaîne que la fonction sos-relay, LOT 26).
create or replace function t.relay_sig_v2_ok(p_request bigint)
returns boolean language sql as $$
  with b as (select t.relay_body(p_request) as j)
  select (j ->> 'v') = '2' and (j ->> 'sig') = encode(extensions.hmac(
           concat_ws(E'\n', 'v2', j ->> 'ts', j ->> 'id', j ->> 'channel', j ->> 'to', j ->> 'kind',
                     j ->> 'route', j ->> 'cred', j ->> 'payload'),
           (select hmac_secret from app.relay_config), 'sha256'), 'hex')
    from b;
$$;
-- Réponse simulée de sos-relay à un job Telegram (getMe, liaison), puis lecture.
create or replace function t.tg_job_respond(p_job uuid, p_content text)
returns void language plpgsql as $$
begin
  insert into net._http_response (id, status_code, content_type, content, timed_out)
  select j.request_id, 200, 'application/json', p_content, false from app.telegram_jobs j where j.id = p_job;
  perform app.telegram_jobs_collect(p_job, null, null);
end $$;
grant execute on all functions in schema t to public;

insert into auth.users (id, email, is_anonymous) values
  (:'P', 'parent-28@exemple.fr', false), (:'P2', 'parent2-28@exemple.fr', false),
  (:'PX', 'autre-28@exemple.fr', false), (:'PG', 'tuteur-28@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true);

select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 28'))->>'id' as fam \gset
insert into public.children (family_id, display_name, age_profile) values (:'fam', 'Léa', 'preteen') returning id as lea \gset
-- Textes du LOT 26 seulement (2026-12-11) : tout l'existant, CallMeBot compris.
select public.child_attest(:'lea', jsonb_build_object('parental_authority', true, 'child_informed', true,
                                                      'version', '2026-12-11')) \g /dev/null
select (public.pairing_start(:'fam', :'lea'))->>'code' as code_l \gset
reset role;
-- (Une attestation sur la version en vigueur peut accompagner la création de l'enfant :
-- on ne garde que celle du LOT 26.)
delete from public.consents where child_id = :'lea' and version > '2026-12-11';
insert into public.memberships (family_id, user_id, role) values (:'fam', :'P2', 'parent'), (:'fam', :'PG', 'guardian');
select t.act(:'PX', false); set role authenticated;
select (public.create_family('MARTIN 28'))->>'id' as famx \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"Pixel"}'::jsonb) ->> 'device_id' as dl \gset
reset role;
select t.ok(:'dl' is not null and app.has_parental_attestation(:'lea'), 'L28 mise en place : Léa appairée, textes 2026-12-11 attestés');

-- Relais configuré, AUCUN prestataire payant ; fonction à jour (route Telegram déclarée).
update app.relay_config set function_url = 'https://relais.exemple.fr/functions/v1/sos-relay', enabled = true,
       sms_ready = false, whatsapp_ready = false, free_ready = false, callmebot_ready = false, telegram_ready = true,
       probed_at = now(), probe_request_id = null, probe_error = null, console_url = 'https://exemple.github.io/console/',
       episode_cap = 10, daily_cap = 30, sos_reserve = 10;

-- =============================================================================
-- D (début) — Textes à trois niveaux
-- =============================================================================
-- (LOT 38 : la version en vigueur monte à 2026-12-26 ; Telegram garde 2026-12-12 pour minimum.)
select t.ok(app.legal_version() >= '2026-12-12' and app.legal_base_version() = '2026-12-09'
            and app.legal_callmebot_version() = '2026-12-11' and app.legal_telegram_version() = '2026-12-12'
            and app.legal_version_ok('2026-12-09') and app.legal_version_ok('2026-12-12')
            and not app.legal_version_ok((app.legal_version()::date + 1)::text),
            'D1 versions : Telegram 2026-12-12, CallMeBot 2026-12-11, base 2026-12-09, rien au-delà de la version en vigueur');
select t.ok(app.has_parental_attestation(:'lea') and app.has_current_attestation(:'lea') and not app.has_telegram_attestation(:'lea'),
            'D2 attestation 2026-12-11 : tout l''existant ET CallMeBot gardés (pas de ré-attestation), Telegram non');

-- =============================================================================
-- A — Jeton du bot en écriture seule
-- =============================================================================
select t.act(:'P', false); set role authenticated;
select public.telegram_overview(:'fam') as ov0 \gset
select t.ok((:'ov0'::jsonb ->> 'available') = 'true' and (:'ov0'::jsonb ->> 'terms_ok') = 'false'
            and (:'ov0'::jsonb ->> 'can_manage') = 'true' and (:'ov0'::jsonb -> 'bot') = 'null'::jsonb
            and (:'ov0'::jsonb -> 'link') = 'null'::jsonb,
            'A1 vue d''ensemble : route disponible, aucun bot, textes 2026-12-12 non attestés');
select t.ok((public.telegram_bot_set_token(:'fam', '123:abc') ->> 'error') = 'invalid_token', 'A1 jeton mal formé refusé');
select t.ok((public.telegram_bot_set_token(:'fam', :'TOKEN') ->> 'error') = 'terms_required',
            'A2 textes 2026-12-12 non attestés : activation de Telegram refusée');
reset role;
select t.ok(not exists (select 1 from app.telegram_bots where family_id = :'fam'), 'A2 … rien n''est enregistré');
select t.act(:'P', false); set role authenticated;
select public.child_attest(:'lea', jsonb_build_object('parental_authority', true, 'child_informed', true,
                                                      'version', app.legal_version())) \g /dev/null
reset role;
select t.ok(app.has_telegram_attestation(:'lea') and app.relay_telegram_terms_ok(:'fam'), 'A2 ré-attestation 2026-12-12');

select t.act(:'PX', false); set role authenticated;
select t.ok((public.telegram_bot_set_token(:'fam', :'TOKEN') ->> 'error') = 'forbidden', 'A3 un parent d''une autre famille ne pose pas de jeton');
select t.ok((public.telegram_overview(:'fam') ->> 'error') = 'forbidden', 'A3 … ni ne lit la carte Telegram de cette famille');
reset role;
select t.act(:'PG', false); set role authenticated;
select t.ok((public.telegram_bot_set_token(:'fam', :'TOKEN') ->> 'error') = 'forbidden'
            and (public.telegram_overview(:'fam') ->> 'can_manage') = 'false',
            'A3 un tuteur lie son compte mais ne règle pas le bot de la famille');
reset role;
select t.act(:'AL', true); set role authenticated;
select t.err(format('select public.telegram_overview(%L)', :'fam'), 'adult_account_required', 'A3 l''appareil de l''enfant ne lit rien');
reset role;
set role anon;
select t.err($$select public.telegram_overview('28000000-0000-0000-0000-0000000000ff')$$, 'permission denied', 'A3 rôle anonyme : aucune RPC Telegram');
reset role;

select t.act(:'P', false); set role authenticated;
select public.telegram_bot_set_token(:'fam', '  ' || :'TOKEN' || ' ') as set1 \gset
select t.ok((:'set1'::jsonb ->> 'ok') = 'true' and (:'set1'::jsonb ->> 'job_id') is not null and position(:'TOKEN' in :'set1') = 0,
            'A4 jeton enregistré (espaces ignorés), jamais rendu');
select public.telegram_overview(:'fam') as ov1 \gset
select t.ok(position(:'TOKEN' in :'ov1') = 0 and (:'ov1'::jsonb -> 'bot' ->> 'stored_at') is not null
            and (:'ov1'::jsonb -> 'bot' ->> 'checking') = 'true' and (:'ov1'::jsonb -> 'bot' ->> 'username') is null,
            'A4 vue d''ensemble : « jeton enregistré le … », nom du bot en cours de lecture ; jamais le jeton');
select t.err($$select * from app.telegram_bots$$, 'permission denied', 'A4 jeton illisible par le parent (table)');
select t.err($$select app.secret_open('pgcrypto', null, null)$$, 'permission denied', 'A4 … ni par la fonction de déchiffrement');
select t.err($$select * from app.telegram_links$$, 'permission denied', 'A4 liaisons illisibles');
select t.err($$select * from app.telegram_link_codes$$, 'permission denied', 'A4 codes de liaison illisibles');
select t.err($$select * from app.telegram_jobs$$, 'permission denied', 'A4 jobs illisibles');
reset role;
select t.ok((select backend = 'pgcrypto' and vault_id is null and bot_id = 7000000001
                    and position(convert_to(:'TOKEN', 'UTF8') in ciphertext) = 0
                    and position(convert_to('AAFictif', 'UTF8') in ciphertext) = 0
               from app.telegram_bots where family_id = :'fam'),
            'A4 chiffré au repos (pgcrypto, clé hors table) ; identifiant public du bot gardé');
select t.ok(exists (select 1 from public.audit_log where family_id = :'fam' and action = 'telegram.bot_token_set'
                      and actor_id = :'P' and detail::text !~ 'AAFictif' and subject_child_id is null),
            'A4 journalisé sans le jeton, sans enfant visé');

-- getMe : requête signée v2 ; la réponse donne le nom du bot.
select (:'set1'::jsonb ->> 'job_id') as job_me \gset
select request_id as me_req from app.telegram_jobs where id = :'job_me' \gset
select t.ok(t.relay_sig_v2_ok(:'me_req') and (t.relay_body(:'me_req') ->> 'channel') = 'telegram'
            and (t.relay_body(:'me_req') ->> 'route') = 'telegram' and (t.relay_body(:'me_req') ->> 'kind') = 'getme'
            and (t.relay_body(:'me_req') ->> 'to') = ''
            and (t.relay_body(:'me_req') ->> 'cred')::jsonb = jsonb_build_object('token', :'TOKEN'),
            'A5 getMe : requête signée v2 vers sos-relay (jeton couvert par la signature, jamais en clair ailleurs)');
-- Réponse dont l'identifiant de bot ne correspond pas au jeton : ignorée.
select t.tg_job_respond(:'job_me', '{"outcome":"bot","username":"faux_bot","bot_id":"123456"}');
select t.ok((select bot_username is null from app.telegram_bots where family_id = :'fam'),
            'A5 réponse d''un autre bot ignorée');
select t.act(:'P', false); set role authenticated;
select public.telegram_overview(:'fam') \g /dev/null
reset role;
select t.ok((select count(*) from app.telegram_jobs where family_id = :'fam' and kind = 'getme') = 1,
            'A5 nouvel essai getMe une minute plus tard au plus (pas de rafale)');
update app.telegram_jobs set created_at = now() - interval '2 minutes' where family_id = :'fam';
select t.act(:'P', false); set role authenticated;
select public.telegram_overview(:'fam') \g /dev/null
reset role;
select id as job_me2 from app.telegram_jobs where family_id = :'fam' and kind = 'getme' and status = 'sending' \gset
select t.tg_job_respond(:'job_me2', '{"outcome":"bot","username":"alertes_durand_bot","bot_id":"7000000001","provider_status":200}');
select t.ok((select bot_username = 'alertes_durand_bot' and checked_at is not null from app.telegram_bots where family_id = :'fam')
            and not exists (select 1 from net._http_response r join app.telegram_jobs j on j.request_id = r.id where j.id = :'job_me2'),
            'A6 nom du bot lu par getMe ; réponse effacée après lecture');

-- =============================================================================
-- B — Liaison sans webhook public
-- =============================================================================
select t.act(:'P', false); set role authenticated;
select t.ok((public.telegram_link_check(:'fam') ->> 'error') = 'code_expired', 'B1 « Vérifier » sans lien demandé : rien à vérifier');
select public.telegram_link_start(:'fam') as ls1 \gset
reset role;
select substring(:'ls1'::jsonb ->> 'url' from '\?start=([0-9a-f]+)$') as code1 \gset
select t.ok((:'ls1'::jsonb ->> 'url') ~ '^https://t\.me/alertes_durand_bot\?start=[0-9a-f]{32}$'
            and (:'ls1'::jsonb ->> 'expires_at')::timestamptz between now() + interval '9 minutes' and now() + interval '11 minutes',
            'B1 lien https://t.me/<bot>?start=<code aléatoire 128 bits>, valable 10 minutes');
select t.ok((select code_hash = encode(extensions.digest(:'code1', 'sha256'), 'hex') from app.telegram_link_codes
              where family_id = :'fam' and user_id = :'P')
            and not exists (select 1 from app.telegram_link_codes c where c.code_hash = :'code1'),
            'B1 seule l''EMPREINTE du code est gardée');
select t.act(:'P', false); set role authenticated;
select public.telegram_link_check(:'fam') as chk1 \gset
select t.ok((public.telegram_link_check(:'fam') ->> 'job_id') = (:'chk1'::jsonb ->> 'job_id'),
            'B2 « Vérifier » deux fois : une seule recherche en cours');
reset role;
select (:'chk1'::jsonb ->> 'job_id') as job_l1 \gset
select request_id as l1_req from app.telegram_jobs where id = :'job_l1' \gset
select t.ok(t.relay_sig_v2_ok(:'l1_req') and (t.relay_body(:'l1_req') ->> 'kind') = 'link'
            and ((t.relay_body(:'l1_req') ->> 'payload')::jsonb ->> 'code_hash') = encode(extensions.digest(:'code1', 'sha256'), 'hex')
            and ((t.relay_body(:'l1_req') ->> 'payload')::jsonb ->> 'offset') = '0'
            and position(:'code1' in convert_from((select body from net.http_request_queue where id = :'l1_req'), 'UTF8')) = 0,
            'B2 job « link » signé : empreinte du code et curseur getUpdates ; le code en clair ne quitte pas la base');
select t.tg_job_respond(:'job_l1', '{"outcome":"not_found","provider_status":200,"next_offset":5}');
select t.act(:'P', false); set role authenticated;
select public.telegram_job_status(:'job_l1') as st1 \gset
reset role;
select t.ok((:'st1'::jsonb ->> 'status') = 'done' and (:'st1'::jsonb ->> 'result') = 'not_found' and (:'st1'::jsonb ->> 'linked') = 'false'
            and (select updates_offset from app.telegram_bots where family_id = :'fam') = 5,
            'B3 « Démarrer » pas encore appuyé : pas trouvé ; curseur getUpdates avancé');
select t.act(:'P2', false); set role authenticated;
select t.ok((public.telegram_job_status(:'job_l1') ->> 'error') = 'not_found', 'B3 le job de liaison d''un autre adulte est illisible');
reset role;

select t.act(:'P', false); set role authenticated;
select (public.telegram_link_check(:'fam') ->> 'job_id') as job_l2 \gset
reset role;
select t.tg_job_respond(:'job_l2', '{"outcome":"linked","provider_status":200,"chat_id":"' || :'CHAT' || '","next_offset":7,"confirm":"sent"}');
select t.act(:'P', false); set role authenticated;
select public.telegram_job_status(:'job_l2') as st2 \gset
select public.telegram_overview(:'fam') as ov2 \gset
reset role;
select t.ok((:'st2'::jsonb ->> 'result') = 'linked' and (:'st2'::jsonb ->> 'linked') = 'true'
            and (:'ov2'::jsonb -> 'link' ->> 'linked_at') is not null and (:'ov2'::jsonb ->> 'linked_adults') = '1'
            and position(:'CHAT' in :'ov2') = 0 and position(:'CHAT' in :'st2') = 0,
            'B4 compte lié ; la console voit « lié », jamais le chat_id');
select t.ok((select backend = 'pgcrypto' and position(convert_to(:'CHAT', 'UTF8') in ciphertext) = 0 and bot_id = 7000000001
               from app.telegram_links where family_id = :'fam' and user_id = :'P')
            and app.secret_open((select backend from app.telegram_links where family_id = :'fam' and user_id = :'P'), null,
                                (select ciphertext from app.telegram_links where family_id = :'fam' and user_id = :'P')) = :'CHAT',
            'B4 chat_id chiffré au repos');
select t.ok(not exists (select 1 from app.telegram_link_codes where family_id = :'fam' and user_id = :'P')
            and not exists (select 1 from net._http_response where content like '%' || :'CHAT' || '%')
            and (select updates_offset from app.telegram_bots where family_id = :'fam') = 7,
            'B4 code consommé (usage unique) ; réponse contenant le chat_id effacée');
select t.ok(exists (select 1 from public.audit_log where family_id = :'fam' and action = 'telegram.linked' and actor_id = :'P'
                      and detail::text !~ :'CHAT'),
            'B4 liaison journalisée au nom du parent, sans le chat_id');
select t.act(:'P', false); set role authenticated;
select t.ok((public.telegram_link_check(:'fam') ->> 'error') = 'code_expired', 'B5 code déjà utilisé : « Vérifier » refusé');
reset role;

-- Rejeu d'une réponse « linked » pour un code déjà consommé : refusé.
insert into app.telegram_jobs (id, kind, family_id, user_id, bot_id, status, request_id, requested_at)
values (gen_random_uuid(), 'link', :'fam', :'P', 7000000001, 'sending', 900028001, now()) returning id as job_replay \gset
select t.tg_job_respond(:'job_replay', '{"outcome":"linked","chat_id":"999999","confirm":"sent"}');
select t.ok((select result from app.telegram_jobs where id = :'job_replay') = 'code_expired'
            and app.secret_open((select backend from app.telegram_links where family_id = :'fam' and user_id = :'P'), null,
                                (select ciphertext from app.telegram_links where family_id = :'fam' and user_id = :'P')) = :'CHAT',
            'B5 réponse rejouée sans code valable : liaison inchangée');

-- Code EXPIRÉ (10 minutes dépassées).
select t.act(:'P2', false); set role authenticated;
select public.telegram_link_start(:'fam') as ls2 \gset
reset role;
update app.telegram_link_codes set expires_at = now() - interval '1 second' where family_id = :'fam' and user_id = :'P2';
select t.act(:'P2', false); set role authenticated;
select t.ok((public.telegram_link_check(:'fam') ->> 'error') = 'code_expired', 'B6 code expiré : « Vérifier » refusé');
select public.telegram_link_start(:'fam') as ls3 \gset
select (public.telegram_link_check(:'fam') ->> 'job_id') as job_p2 \gset
reset role;
select t.ok((:'ls3'::jsonb ->> 'url') <> (:'ls2'::jsonb ->> 'url'), 'B6 nouveau lien = nouveau code');
-- Le code expire ENTRE la recherche et la réponse : il est encore accepté s'il était
-- valable au moment de « Vérifier » (le parent a fait sa part à temps).
select t.tg_job_respond(:'job_p2', '{"outcome":"linked","chat_id":"' || :'CHAT2' || '","next_offset":9,"confirm":"sent"}');
select t.ok(exists (select 1 from app.telegram_links where family_id = :'fam' and user_id = :'P2'),
            'B6 co-parent lié à son tour (chaque adulte lie SON compte)');

-- Contrôles d'accès de la liaison.
select t.act(:'AL', true); set role authenticated;
select t.err(format('select public.telegram_link_start(%L)', :'fam'), 'adult_account_required', 'B7 l''appareil de l''enfant ne lie rien');
reset role;
select t.act(:'PX', false); set role authenticated;
select t.ok((public.telegram_link_start(:'fam') ->> 'error') = 'forbidden'
            and (public.telegram_unlink(:'fam') ->> 'error') = 'forbidden'
            and (public.telegram_test(:'fam') ->> 'error') = 'forbidden',
            'B7 un parent d''une autre famille ne lie, ne retire, n''essaie rien');
reset role;

-- =============================================================================
-- C — SOS par Telegram
-- =============================================================================
select gen_random_uuid() as sos1 \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos1', :'fam', :'lea', :'dl', 'active');
reset role;
select o.id as tg_row, o.request_id as tg_req from app.sos_relay_outbox o
 where o.sos_id = :'sos1' and o.user_id = :'P' and o.channel = 'telegram' and o.kind = 'sos' \gset
select t.relay_body(:'tg_req') as tg_body \gset
select t.ok((select count(*) from app.sos_relay_outbox where sos_id = :'sos1' and channel = 'telegram' and kind = 'sos') = 2
            and (select status = 'sending' and route = 'telegram' and phone_id is null from app.sos_relay_outbox where id = :'tg_row'),
            'C1 SOS : un message Telegram par adulte lié, parti aussitôt (route « telegram »)');
select t.ok(t.relay_sig_v2_ok(:'tg_req') and (:'tg_body'::jsonb ->> 'channel') = 'telegram' and (:'tg_body'::jsonb ->> 'to') = ''
            and (:'tg_body'::jsonb ->> 'cred')::jsonb = jsonb_build_object('token', :'TOKEN', 'chat_id', :'CHAT'),
            'C1 requête v2 signée : jeton et conversation couverts par la signature');
select t.ok(((:'tg_body'::jsonb ->> 'payload')::jsonb ->> 'child') = 'Léa' and ((:'tg_body'::jsonb ->> 'payload')::jsonb ->> 'link') like 'https://exemple.github.io/console/%'
            and not ((:'tg_body'::jsonb ->> 'payload')::jsonb ? 'notes') and not ((:'tg_body'::jsonb ->> 'payload')::jsonb ? 'photos'),
            'C1 CONTENU MINIMAL dès la base : prénom, heure, lien ; ni messages ni photos');
-- Message libre de l'enfant : jamais envoyé à Telegram.
select t.act(:'AL', true); set role authenticated;
select public.sos_add_note(gen_random_uuid(), :'sos1', null, 'Je suis cachée derrière le gymnase') \g /dev/null
reset role;
select t.relay_answer_all('{"outcome":"sent","provider_status":200,"provider_ref":"77","route":"telegram"}');
select t.ok((select notified_at is not null from public.sos_events where id = :'sos1')
            and (select last_ok_at is not null from app.telegram_links where family_id = :'fam' and user_id = :'P'),
            'C2 envoi accepté : « tes parents ont été prévenus », liaison confirmée');
select o.id as tg_upd from app.sos_relay_outbox o where o.sos_id = :'sos1' and o.user_id = :'P' and o.channel = 'telegram' and o.kind = 'update' \gset
update app.sos_relay_outbox set next_attempt_at = now() where id = :'tg_upd';
select app.relay_dispatch(:'tg_upd', null, 1) \g /dev/null
select request_id as upd_req from app.sos_relay_outbox where id = :'tg_upd' \gset
select t.ok((select status from app.sos_relay_outbox where id = :'tg_upd') = 'sending'
            and not ((t.relay_body(:'upd_req') ->> 'payload')::jsonb ? 'notes')
            and convert_from((select body from net.http_request_queue where id = :'upd_req'), 'UTF8') !~ 'gymnase',
            'C3 message de l''enfant ajouté : la requête Telegram ne contient NI son texte NI le nombre de photos');

-- LOT 24 — relance (appui répété sur SOS) : part aussi par Telegram, au contenu minimal,
-- 2 min après le premier message (0106).
update app.sos_relay_outbox set created_at = created_at - interval '121 seconds' where sos_id = :'sos1';
select t.act(:'AL', true); set role authenticated;
select public.sos_repress(:'sos1') as rep1 \gset
reset role;
select o.request_id as rep_req from app.sos_relay_outbox o
 where o.sos_id = :'sos1' and o.user_id = :'P' and o.channel = 'telegram' and o.kind = 'repress' \gset
select t.ok((:'rep1'::jsonb ->> 'alerted') = 'true' and t.relay_sig_v2_ok(:'rep_req')
            and (t.relay_body(:'rep_req') ->> 'kind') = 'repress'
            and not ((t.relay_body(:'rep_req') ->> 'payload')::jsonb ? 'notes')
            and convert_from((select body from net.http_request_queue where id = :'rep_req'), 'UTF8') !~ 'gymnase',
            'C3 relance du SOS (LOT 24) : envoyée par Telegram, toujours au contenu minimal');
update app.sos_relay_outbox set status = 'sent', sent_at = now() where sos_id = :'sos1' and kind = 'repress' and status = 'sending';

-- 429 : reprise APRÈS le délai demandé par Telegram.
select t.relay_respond(:'tg_upd', 200, '{"outcome":"retry","provider_status":429,"route":"telegram","error":"telegram_rate","retry_after":120}');
select app.relay_collect(:'tg_upd', null) \g /dev/null
select t.ok((select status = 'pending' and last_error = 'telegram_rate' and next_attempt_at >= now() + interval '119 seconds'
               from app.sos_relay_outbox where id = :'tg_upd'),
            'C4 429 : repris, jamais avant retry_after (120 s)');

-- Ce que lit l'enfant : Telegram compte comme un moyen de prévenir.
select t.act(:'AL', true); set role authenticated;
select t.ok((public.sos_call_contacts() -> 'channels' ->> 'telegram') = 'true'
            and (public.sos_delivery_state(:'sos1') ->> 'can_notify') = 'true',
            'C5 l''enfant lit « Telegram » et « prévenus » (même prédicat que l''envoi)');
reset role;
select t.act(:'P', false); set role authenticated;
select public.sos_relay_status(:'sos1') as rs1 \gset
reset role;
select t.ok((select count(*) from jsonb_array_elements(:'rs1'::jsonb -> 'items') i where i ->> 'channel' = 'telegram') >= 2
            and position(:'CHAT' in :'rs1') = 0 and position('AAFictif' in :'rs1') = 0,
            'C5 fiche du SOS : envois Telegram listés, sans jeton ni conversation');

-- Bot bloqué par le co-parent : signalé ; plus d'envoi de SOS vers lui ; l'essai le débloque.
select o.id as p2_row from app.sos_relay_outbox o where o.sos_id = :'sos1' and o.user_id = :'P2' and o.channel = 'telegram' and o.kind = 'sos' \gset
select t.ok((select status from app.sos_relay_outbox where id = :'p2_row') = 'sent', 'C6 (mise en place : SOS reçu par le co-parent)');
select (select id from app.telegram_links where family_id = :'fam' and user_id = :'P2') as link_p2 \gset
select t.act(:'P2', false); set role authenticated;
select (public.telegram_test(:'fam') ->> 'id') as test_p2 \gset
reset role;
select t.relay_respond(:'test_p2', 200, '{"outcome":"rejected","provider_status":403,"route":"telegram","error":"telegram_blocked"}');
select app.relay_collect(:'test_p2', null) \g /dev/null
select t.ok((select blocked_at is not null from app.telegram_links where id = :'link_p2')
            and (select status = 'failed' and last_error = 'telegram_blocked' from app.sos_relay_outbox where id = :'test_p2')
            and not app.relay_telegram_ok(:'link_p2', 'sos', :'lea') and app.relay_telegram_ok(:'link_p2', 'test', null),
            'C6 bot bloqué : signalé, plus de SOS vers ce compte, essai toujours possible');
select t.act(:'P2', false); set role authenticated;
select (public.telegram_overview(:'fam') -> 'link' ->> 'blocked_at') is not null as p2_blocked \gset
select (public.telegram_test(:'fam') ->> 'id') as test_p2b \gset
select t.ok(:'p2_blocked', 'C6 la console du co-parent le dit');
reset role;
select t.relay_respond(:'test_p2b', 200, '{"outcome":"sent","provider_status":200,"route":"telegram"}');
select t.act(:'P2', false); set role authenticated;
select t.ok((public.sos_relay_test_status(:'test_p2b') ->> 'status') = 'sent', 'C6 essai réussi (état relu par sos_relay_test_status)');
reset role;
select t.ok((select blocked_at is null from app.telegram_links where id = :'link_p2'), 'C6 bot débloqué : liaison rétablie');

-- Jeton refusé par Telegram (révoqué dans @BotFather) : signalé ; plus rien ne part.
select t.act(:'P2', false); set role authenticated;
select (public.telegram_test(:'fam') ->> 'id') as test_p2c \gset
reset role;
select t.relay_respond(:'test_p2c', 200, '{"outcome":"rejected","provider_status":401,"route":"telegram","error":"telegram_auth"}');
select app.relay_collect(:'test_p2c', null) \g /dev/null
select t.ok((select auth_failed_at is not null from app.telegram_bots where family_id = :'fam')
            and not app.relay_telegram_ok(:'link_p2', 'test', null),
            'C7 jeton refusé : signalé, plus aucun envoi');
select t.act(:'P', false); set role authenticated;
select t.ok((public.telegram_overview(:'fam') -> 'bot' ->> 'auth_failed_at') is not null
            and (public.telegram_link_start(:'fam') ->> 'error') = 'bot_not_ready',
            'C7 la console le dit ; aucune nouvelle liaison avec un jeton refusé');
-- Nouveau jeton du MÊME bot : liaisons gardées, refus effacé.
select public.telegram_bot_set_token(:'fam', :'TOKEN2') as set2 \gset
reset role;
select t.ok((:'set2'::jsonb ->> 'links_cleared') = 'false'
            and (select count(*) from app.telegram_links where family_id = :'fam') = 2
            and (select auth_failed_at is null and bot_username = 'alertes_durand_bot' from app.telegram_bots where family_id = :'fam'),
            'C8 jeton régénéré pour le même bot : liaisons gardées, nom gardé');
select t.ok(app.relay_telegram_ok(:'link_p2', 'sos', :'lea'), 'C8 … les envois reprennent');

-- Plafonds : comptés sur le canal « telegram », comme sms et whatsapp.
update app.relay_config set episode_cap = 1;
select gen_random_uuid() as sos2 \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos2', :'fam', :'lea', :'dl', 'active');
reset role;
select t.ok((select count(*) from app.sos_relay_outbox where sos_id = :'sos2' and channel = 'telegram' and status <> 'capped') = 1
            and (select count(*) from app.sos_relay_outbox where sos_id = :'sos2' and channel = 'telegram' and status = 'capped' and last_error = 'episode_cap') = 1,
            'C9 plafond par SOS appliqué au canal Telegram');
update app.relay_config set episode_cap = 10;
select o.request_id as sos2_req from app.sos_relay_outbox o where o.sos_id = :'sos2' and o.channel = 'telegram' and o.status = 'sending' limit 1 \gset
select t.ok((t.relay_body(:'sos2_req') ->> 'cred')::jsonb ->> 'token' = :'TOKEN2', 'C9 le nouveau jeton est utilisé');
select t.relay_answer_all('{"outcome":"sent","provider_status":200,"route":"telegram"}');

-- « Retirer » : SA liaison seulement ; envois en attente écartés ; trace gardée.
select gen_random_uuid() as sos3 \gset
update app.relay_config set telegram_ready = false;
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos3', :'fam', :'lea', :'dl', 'active');
reset role;
select t.ok(not exists (select 1 from app.sos_relay_outbox where sos_id = :'sos3' and channel = 'telegram'),
            'C10 fonction sans route Telegram : rien n''est mis en file (jamais un envoi impossible annoncé)');
select t.act(:'AL', true); set role authenticated;
select t.ok((public.sos_call_contacts() -> 'channels' ->> 'telegram') = 'false', 'C10 … et l''enfant ne lit pas « Telegram »');
reset role;
update app.relay_config set telegram_ready = true;
select app.relay_enqueue(:'sos3', 'sos') \g /dev/null
update app.sos_relay_outbox set status = 'pending', request_id = null where sos_id = :'sos3' and channel = 'telegram';
select t.act(:'P2', false); set role authenticated;
select t.ok((public.telegram_unlink(:'fam') ->> 'removed') = 'true', 'C11 « Retirer » (co-parent)');
reset role;
select t.ok(not exists (select 1 from app.telegram_links where id = :'link_p2')
            and exists (select 1 from app.telegram_links where family_id = :'fam' and user_id = :'P')
            and (select status = 'skipped' and last_error = 'recipient_changed' and telegram_link_id is null
                   from app.sos_relay_outbox where sos_id = :'sos3' and user_id = :'P2' and channel = 'telegram')
            and exists (select 1 from app.sos_relay_outbox where sos_id = :'sos1' and user_id = :'P2' and channel = 'telegram' and status = 'sent')
            and exists (select 1 from public.audit_log where family_id = :'fam' and action = 'telegram.unlinked' and actor_id = :'P2'),
            'C11 liaison du co-parent retirée (journalisé) ; la sienne écartée en attente, l''historique gardé ; celle de l''autre parent intacte');
select t.relay_answer_all('{"outcome":"sent","provider_status":200,"route":"telegram"}');
select app.relay_dispatch(null, :'sos3', 20) \g /dev/null
select t.relay_answer_all('{"outcome":"sent","provider_status":200,"route":"telegram"}');

-- Fonction qui ne sait plus emprunter la route : route retirée jusqu'à la sonde suivante.
select t.act(:'P', false); set role authenticated;
select (public.telegram_test(:'fam') ->> 'id') as test_p \gset
reset role;
select t.relay_respond(:'test_p', 200, '{"outcome":"not_configured","provider_status":null}');
select app.relay_collect(:'test_p', null) \g /dev/null
select t.ok(not app.relay_telegram_available() and (select status from app.sos_relay_outbox where id = :'test_p') = 'failed',
            'C12 « not_configured » : route Telegram retirée (la sonde la rétablira)');
update app.relay_config set telegram_ready = true;

-- =============================================================================
-- D — La nouvelle attestation ne bloque QUE Telegram.
-- =============================================================================
delete from public.consents where child_id = :'lea' and version = app.legal_version();
select t.ok(app.has_parental_attestation(:'lea') and app.has_current_attestation(:'lea')
            and not app.relay_telegram_ok((select id from app.telegram_links where family_id = :'fam' and user_id = :'P'), 'sos', :'lea'),
            'D3 Léa attestée en 2026-12-11 seulement : SOS, push, SMS, CallMeBot gardés ; Telegram coupé');
select gen_random_uuid() as sos4 \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos4', :'fam', :'lea', :'dl', 'active');
select t.ok((public.sos_call_contacts() -> 'channels' ->> 'telegram') = 'false', 'D3 l''enfant ne lit pas « Telegram »');
reset role;
select t.ok(exists (select 1 from public.sos_events where id = :'sos4')
            and exists (select 1 from public.parent_alerts where source_id = :'sos4' and type = 'sos')
            and not exists (select 1 from app.sos_relay_outbox where sos_id = :'sos4' and channel = 'telegram'),
            'D3 le SOS part et l''alerte de la console aussi ; seul Telegram ne part pas');
select t.act(:'P', false); set role authenticated;
select public.telegram_overview(:'fam') as ov4 \gset
select t.ok((:'ov4'::jsonb ->> 'terms_ok') = 'false' and (public.telegram_link_start(:'fam') ->> 'error') = 'terms_required'
            and (public.telegram_test(:'fam') ->> 'error') = 'terms_required'
            and (public.sos_relay_overview() ->> 'terms_ok') = 'true',
            'D4 la console le dit (Telegram), sans rien bloquer d''autre');
reset role;
-- Attestation de BASE seulement (2026-12-09) : l'existant reste, CallMeBot et Telegram non.
delete from public.consents where child_id = :'lea' and version = '2026-12-11';
insert into public.consents (family_id, child_id, purpose, basis, granted, version, source)
select :'fam', :'lea', x, 'parental_authority', true, '2026-12-09', 'rpc'
  from unnest(array['parental_authority', 'child_informed']) x
 where not exists (select 1 from public.consents c where c.child_id = :'lea' and c.purpose = x and c.version = '2026-12-09');
select t.ok(app.has_parental_attestation(:'lea') and not app.has_current_attestation(:'lea') and not app.has_telegram_attestation(:'lea'),
            'D5 attestation de base : tout l''existant gardé, CallMeBot et Telegram non');
select t.act(:'P', false); set role authenticated;
select public.child_attest(:'lea', jsonb_build_object('parental_authority', true, 'child_informed', true,
                                                      'version', app.legal_version())) \g /dev/null
reset role;
select t.ok(app.has_telegram_attestation(:'lea') and app.has_current_attestation(:'lea'), 'D6 ré-attestée (2026-12-12 vaut aussi pour CallMeBot)');

-- =============================================================================
-- E — Sonde, autre bot, départ d'un adulte, coffre Vault, effacement
-- =============================================================================
-- Sonde : fonction antérieure au LOT 28 (champ absent) → route non empruntée.
update app.relay_config set probed_at = null, probe_request_id = null, probe_error = null;
select app.relay_probe() \g /dev/null
select probe_request_id as probe from app.relay_config \gset
insert into net._http_response (id, status_code, content, timed_out)
values (:'probe', 200, '{"outcome":"status","sms":false,"whatsapp":false,"free":true,"callmebot":true}', false);
select app.relay_probe() \g /dev/null
select t.ok(not app.relay_telegram_available() and (select free_ready from app.relay_config), 'E1 fonction plus ancienne : Telegram non emprunté');
update app.relay_config set probed_at = null, probe_request_id = null, probe_error = null;
select app.relay_probe() \g /dev/null
select probe_request_id as probe2 from app.relay_config \gset
insert into net._http_response (id, status_code, content, timed_out)
values (:'probe2', 200, '{"outcome":"status","sms":false,"whatsapp":false,"free":true,"callmebot":true,"telegram":true}', false);
select app.relay_probe() \g /dev/null
select t.ok(app.relay_telegram_available(), 'E1 fonction à jour : route Telegram déclarée par la sonde');

-- Jeton d'un AUTRE bot : les liaisons (conversations de l'ancien bot) sont retirées.
select t.act(:'P2', false); set role authenticated;
select public.telegram_link_start(:'fam') \g /dev/null
reset role;
select t.act(:'P', false); set role authenticated;
select public.telegram_bot_set_token(:'fam', :'TOKEN3') as set3 \gset
reset role;
select t.ok((:'set3'::jsonb ->> 'links_cleared') = 'true'
            and not exists (select 1 from app.telegram_links where family_id = :'fam')
            and not exists (select 1 from app.telegram_link_codes where family_id = :'fam')
            and (select bot_id = 7000000999 and bot_username is null and updates_offset = 0 from app.telegram_bots where family_id = :'fam'),
            'E2 autre bot : liaisons et codes retirés, nom et curseur remis à zéro');

-- Départ d'un adulte : sa liaison part avec lui.
select (:'set3'::jsonb ->> 'job_id') as job_me3 \gset
select t.tg_job_respond(:'job_me3', '{"outcome":"bot","username":"alertes_durand2_bot","bot_id":"7000000999"}');
select t.act(:'P2', false); set role authenticated;
select public.telegram_link_start(:'fam') \g /dev/null
select (public.telegram_link_check(:'fam') ->> 'job_id') as job_p2b \gset
reset role;
select t.tg_job_respond(:'job_p2b', '{"outcome":"linked","chat_id":"' || :'CHAT2' || '","confirm":"sent"}');
select t.ok(exists (select 1 from app.telegram_links where family_id = :'fam' and user_id = :'P2'), 'E3 (mise en place : co-parent lié au nouveau bot)');
delete from public.memberships where family_id = :'fam' and user_id = :'P2';
select t.ok(not exists (select 1 from app.telegram_links where family_id = :'fam' and user_id = :'P2'),
            'E3 un adulte qui quitte la famille perd sa liaison Telegram');

-- Coffre Supabase Vault (bouchon) : jeton et conversation y vont ; effacés avec la ligne.
create schema if not exists vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, description text, secret text);
create view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null)
returns uuid language sql as $$ insert into vault.secrets (name, description, secret) values (new_name, new_description, new_secret) returning id $$;
select t.act(:'P', false); set role authenticated;
select public.telegram_bot_set_token(:'fam', :'TOKEN3') \g /dev/null
reset role;
select vault_id as vb1 from app.telegram_bots where family_id = :'fam' \gset
select t.ok((select backend = 'vault' and ciphertext is null from app.telegram_bots where family_id = :'fam')
            and (select secret from vault.secrets where id = :'vb1') = :'TOKEN3',
            'E4 Vault présent : jeton dans le coffre Supabase Vault');
select t.act(:'P', false); set role authenticated;
select public.telegram_bot_set_token(:'fam', :'TOKEN3') \g /dev/null
reset role;
select t.ok(not exists (select 1 from vault.secrets where id = :'vb1'), 'E4 jeton remplacé : ancien secret effacé du coffre');
select t.act(:'P', false); set role authenticated;
select public.telegram_link_start(:'fam') \g /dev/null
select (public.telegram_link_check(:'fam') ->> 'job_id') as job_v \gset
reset role;
select t.ok((t.relay_body((select request_id from app.telegram_jobs where id = :'job_v')) ->> 'cred')::jsonb ->> 'token' = :'TOKEN3',
            'E4 le jeton est relu du coffre pour la requête signée');
select t.tg_job_respond(:'job_v', '{"outcome":"linked","chat_id":"' || :'CHAT' || '","confirm":"sent"}');
select vault_id as vl1 from app.telegram_links where family_id = :'fam' and user_id = :'P' \gset
select t.ok((select secret from vault.secrets where id = :'vl1') = :'CHAT', 'E4 conversation dans le coffre');
select vault_id as vb2 from app.telegram_bots where family_id = :'fam' \gset
select t.act(:'P', false); set role authenticated;
select t.ok((public.telegram_bot_clear(:'fam') ->> 'removed') = 'true', 'E5 « Retirer le bot »');
reset role;
select t.ok(not exists (select 1 from app.telegram_bots where family_id = :'fam')
            and not exists (select 1 from app.telegram_links where family_id = :'fam')
            and not exists (select 1 from vault.secrets where id in (:'vb2', :'vl1'))
            and exists (select 1 from public.audit_log where family_id = :'fam' and action = 'telegram.bot_token_cleared'),
            'E5 bot retiré : jeton et conversations effacés du coffre, journalisé');
drop schema vault cascade;

-- Effacement du compte et de la famille (RGPD) : tout part en cascade.
select t.act(:'P', false); set role authenticated;
select public.telegram_bot_set_token(:'fam', :'TOKEN') \g /dev/null
reset role;
select t.ok(exists (select 1 from app.telegram_bots where family_id = :'fam'), 'E6 (mise en place : bot enregistré)');

-- --- Contrats base ↔ fonction : une vraie requête de SOS (« update ») et de liaison ----
select gen_random_uuid() as sos5 \gset
select (select id from app.telegram_jobs where family_id = :'fam' and kind = 'getme' and status = 'sending' limit 1) as job_me4 \gset
select t.tg_job_respond(:'job_me4', '{"outcome":"bot","username":"alertes_durand_bot","bot_id":"7000000001"}');
select t.act(:'P', false); set role authenticated;
select public.telegram_link_start(:'fam') \g /dev/null
select (public.telegram_link_check(:'fam') ->> 'job_id') as job_c \gset
reset role;
select t.tg_job_respond(:'job_c', '{"outcome":"linked","chat_id":"' || :'CHAT' || '","confirm":"sent"}');
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos5', :'fam', :'lea', :'dl', 'active');
select public.sos_add_note(gen_random_uuid(), :'sos5', null, 'Je suis cachée derrière le gymnase') \g /dev/null
reset role;
select t.relay_answer_all('{"outcome":"sent","provider_status":200,"route":"telegram"}');
update app.sos_relay_outbox set next_attempt_at = now() where sos_id = :'sos5' and kind = 'update';
select app.relay_dispatch(null, :'sos5', 20) \g /dev/null
select t.ok(exists (select 1 from app.sos_relay_outbox where sos_id = :'sos5' and channel = 'telegram' and kind = 'update' and status = 'sending'),
            'E7 (contrat : requête « update » Telegram enregistrée pour la fonction)');
select t.relay_answer_all('{"outcome":"sent","provider_status":200,"route":"telegram"}');

-- --- Nettoyage ------------------------------------------------------------------------
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.sos_events,public.sos_notes,public.parent_alerts,app.push_outbox,app.sos_relay_outbox,app.relay_attempts,public.consents,app.telegram_bots,app.telegram_links,app.telegram_link_codes,app.telegram_jobs}'
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id in (:'fam', :'famx');
delete from auth.users where id in (:'P', :'P2', :'PX', :'PG', :'AL');
delete from app.relay_attempts where user_id in (:'P', :'P2', :'PX', :'PG');
delete from app.telegram_jobs where id = :'job_replay';
update app.relay_config set function_url = null, sms_ready = false, whatsapp_ready = false, free_ready = false,
       callmebot_ready = false, telegram_ready = false,
       probe_request_id = null, probed_at = null, probe_error = null, console_url = null;
select t.ok(not exists (select 1 from app.telegram_bots) and not exists (select 1 from app.telegram_links)
            and not exists (select 1 from app.telegram_link_codes) and not exists (select 1 from app.telegram_jobs),
            'L28 effacement de la famille et des comptes : bot, liaisons, codes et jobs partis en cascade');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'P', :'P2', :'PX', :'PG', :'AL', :'fam', :'famx', :'lea', :'dl']::uuid[]) \gset
select t.ok(:'restes' = '',
            'L28 nettoyage : plus aucune ligne des tables écrites par le fichier ne référence ses familles, enfants, appareils et comptes'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
