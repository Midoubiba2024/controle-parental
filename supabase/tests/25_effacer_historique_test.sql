-- =============================================================================
-- Tests LOT 25 — Effacer tout ou partie des historiques (public.history_erase).
-- Lancé par run.sh après les tests du LOT 22 (réutilise t.act / t.ok / t.err /
-- t.errstate / t.leftovers). Données fictives : « DURAND 25 » (Léa, Hugo) et
-- « MARTIN 25 » (Zoé).
--   A droits : adulte de la famille oui ; autre famille, enfant, anonyme non
--   B aperçu (p_dry_run) : rien n'est effacé
--   C SOS en cours refusé ; SOS clos effacé avec messages, photos (image en base),
--     positions SOS, alertes ; aucune ligne orpheline
--   D consents et journal intacts, ligne « history.erased » ajoutée et lue par l'enfant
--   E rien ne revient : renvoi identique de l'appareil ignoré (SOS, position,
--     appel), ligne datée d'avant un « tout effacer » ignorée, SOS toujours reçu
--   F « plus ancien que 7 jours », périodes, demandes et commandes protégées
--   G plus aucune suppression directe (silencieuse)
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PA  '25000000-0000-0000-0000-000000000091'
\set PA2 '25000000-0000-0000-0000-000000000092'
\set PB  '25000000-0000-0000-0000-000000000093'
\set AL  '25000000-0000-0000-0000-000000000094'
\set AH  '25000000-0000-0000-0000-000000000095'
\set AZ  '25000000-0000-0000-0000-000000000096'

insert into auth.users (id, email, is_anonymous) values
  (:'PA', 'parent-25@exemple.fr', false), (:'PA2', 'parent2-25@exemple.fr', false), (:'PB', 'autre-25@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true), (:'AH', true), (:'AZ', true);

select t.act(:'PA', false); set role authenticated;
select (public.create_family('DURAND 25'))->>'id' as fd \gset
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Léa', 'young_child') returning id as lea \gset
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Hugo', 'preteen') returning id as hugo \gset
reset role;
insert into public.memberships (family_id, user_id, role) values (:'fd', :'PA2', 'parent');
select t.act(:'PA', false); set role authenticated;
select (public.pairing_start(:'fd', :'lea'))->>'code' as code_l \gset
select (public.pairing_start(:'fd', :'hugo'))->>'code' as code_h \gset
reset role;
select t.act(:'PB', false); set role authenticated;
select (public.create_family('MARTIN 25'))->>'id' as fm \gset
insert into public.children (family_id, display_name, age_profile) values (:'fm', 'Zoé', 'teen') returning id as zoe \gset
select (public.pairing_start(:'fm', :'zoe'))->>'code' as code_z \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"Pixel"}'::jsonb) ->> 'device_id' as dl \gset
reset role;
select t.act(:'AH', true); set role authenticated;
select public.pairing_complete(:'code_h', '{"platform":"android","model":"Tablette"}'::jsonb) ->> 'device_id' as dh \gset
reset role;
select t.act(:'AZ', true); set role authenticated;
select public.pairing_complete(:'code_z', '{"platform":"android","model":"Galaxy"}'::jsonb) ->> 'device_id' as dz \gset
reset role;
select t.ok(:'dl' is not null and :'dh' is not null and :'dz' is not null, 'L25 mise en place : 3 appareils appairés');

-- --- Jeu de données (posé par le banc) --------------------------------------------
-- Léa : 8 SOS de test clos (comme en PROD) + 1 SOS EN COURS ; positions ; sites ; appels.
select gen_random_uuid() as sos1 \gset
select gen_random_uuid() as sosa \gset
insert into public.sos_events (id, family_id, child_id, device_id, status, started_at, ended_at)
values (:'sos1', :'fd', :'lea', :'dl', 'resolved', now() - interval '3 days', now() - interval '3 days' + interval '10 minutes');
insert into public.sos_events (family_id, child_id, device_id, status, started_at, ended_at)
select :'fd', :'lea', :'dl', 'resolved', now() - make_interval(days => 3 + g), now() - make_interval(days => 3 + g) + interval '5 minutes'
  from generate_series(1, 7) g;
insert into public.sos_events (id, family_id, child_id, device_id, status, started_at)
values (:'sosa', :'fd', :'lea', :'dl', 'acked', now() - interval '5 minutes');
insert into public.sos_notes (id, sos_id, family_id, child_id, quick_code)
values (gen_random_uuid(), :'sos1', :'fd', :'lea', 'lost'), (gen_random_uuid(), :'sos1', :'fd', :'lea', 'call_me');
select gen_random_uuid() as ph1 \gset
insert into public.sos_photos (id, sos_id, family_id, child_id, device_id, bytes) values (:'ph1', :'sos1', :'fd', :'lea', :'dl', 4);
insert into app.sos_photo_blobs (photo_id, jpeg) values (:'ph1', '\xffd8ffe0'::bytea);
-- Positions : 3 du SOS clos, 2 du SOS en cours, 5 ordinaires (10 jours, 2 jours, aujourd'hui…).
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, source)
select :'fd', :'lea', :'dl', now() - interval '3 days' + make_interval(mins => g), 48.85, 2.35, 'sos' from generate_series(1, 3) g;
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, source)
select :'fd', :'lea', :'dl', now() - interval '5 minutes' + make_interval(secs => 12 * g), 48.86, 2.36, 'sos' from generate_series(1, 2) g;
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, source)
values (:'fd', :'lea', :'dl', now() - interval '10 days', 48.80, 2.30, 'periodic'),
       (:'fd', :'lea', :'dl', now() - interval '9 days',  48.80, 2.30, 'periodic'),
       (:'fd', :'lea', :'dl', now() - interval '2 days',  48.81, 2.31, 'periodic'),
       (:'fd', :'lea', :'dl', now() - interval '1 day',   48.82, 2.32, 'on_demand'),
       (:'fd', :'lea', :'dl', now() - interval '1 hour',  48.83, 2.33, 'periodic');
insert into public.domain_events (family_id, child_id, device_id, domain, action, occurred_at)
select :'fd', :'lea', :'dl', 'jeu-fictif.exemple', 'blocked', now() - make_interval(days => d) from unnest(array[20, 10, 8, 2, 1]) d;
-- Correspondants : codes calculés par le serveur (LOT 38) pour des numéros fictifs.
select app.call_counterparty_code(:'fd', '+33639982501') as corr1, app.call_counterparty_code(:'fd', '+33639982502') as corr2,
       app.call_counterparty_code(:'fd', '+33639982503') as corr3 \gset
insert into public.comm_events (family_id, child_id, device_id, occurred_at, direction, counterparty_hash, duration_ms)
values (:'fd', :'lea', :'dl', now() - interval '2 days', 'incoming', :'corr1', 30000),
       (:'fd', :'lea', :'dl', now() - interval '1 day', 'outgoing', :'corr2', 60000);
-- Zoé (autre famille) : un SOS clos et une position, qui doivent survivre à tout.
select gen_random_uuid() as sosz \gset
insert into public.sos_events (id, family_id, child_id, device_id, status, started_at, ended_at)
values (:'sosz', :'fm', :'zoe', :'dz', 'resolved', now() - interval '2 days', now() - interval '2 days');
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, source)
values (:'fm', :'zoe', :'dz', now() - interval '2 days', 45.75, 4.85, 'periodic');

select min(captured_at) as sosfix_at from public.location_fixes where child_id = :'lea' and source = 'sos' \gset
select count(*) as consents0 from public.consents where family_id = :'fd' \gset
select count(*) as audit0 from public.audit_log where family_id = :'fd' \gset
select t.ok((select count(*) from public.sos_events where child_id = :'lea') = 9
            and (select count(*) from public.parent_alerts where source_table = 'sos_events' and source_id = :'sos1') >= 1,
            'L25 jeu de données : 9 SOS de Léa (8 clos, 1 « Aide en route »), alertes du SOS créées par les déclencheurs');

-- =============================================================================
-- A — Droits
-- =============================================================================
set role anon;
select t.err($$select public.history_erase('sos', '$$ || :'lea' || $$', p_all => true)$$, 'permission denied', 'A1 anonyme (sans compte) : refusé');
reset role;
select t.act(:'AL', true); set role authenticated;
select t.err($$select public.history_erase('sos', '$$ || :'lea' || $$', p_all => true)$$, 'adult_account_required', 'A2 l''appareil de l''enfant : refusé');
reset role;
select t.act(:'PB', false); set role authenticated;
select t.err($$select public.history_erase('sos', '$$ || :'lea' || $$', p_all => true)$$, 'forbidden', 'A3 parent d''une autre famille, enfant de DURAND : refusé');
select t.err($$select public.history_erase('alerts', null, '$$ || :'fd' || $$', p_all => true)$$, 'forbidden', 'A3 parent d''une autre famille, alertes de DURAND : refusé');
select t.err($$select public.history_erase('sos', '$$ || :'lea' || $$', '$$ || :'fm' || $$', p_all => true)$$, 'forbidden', 'A3 famille annoncée différente de celle de l''enfant : refusé');
-- Son propre enfant, mais les identifiants d'un SOS de Léa : rien n'est effacé chez DURAND.
select (public.history_erase('sos', :'zoe', p_ids => array[:'sos1']::uuid[]) ->> 'deleted') as a4 \gset
reset role;
select t.ok(:'a4' = '0' and exists (select 1 from public.sos_events where id = :'sos1'),
            'A4 identifiants d''une autre famille glissés dans la sélection : 0 effacé, le SOS de Léa reste');
select t.act(:'PA', false); set role authenticated;
select t.err($$select public.history_erase('consents', '$$ || :'lea' || $$', p_all => true)$$, 'invalid_kind', 'A5 « consents » n''est pas un historique effaçable');
select t.err($$select public.history_erase('audit', '$$ || :'lea' || $$', p_all => true)$$, 'invalid_kind', 'A5 le journal n''est pas un historique effaçable');
select t.err($$select public.history_erase('sos', '$$ || :'lea' || $$', p_all => true, p_older_than_days => 7)$$, 'invalid_scope', 'A6 deux portées à la fois : refusé');
select t.err($$select public.history_erase('sos', '$$ || :'lea' || $$')$$, 'invalid_scope', 'A6 aucune portée : refusé');
select t.err($$select public.history_erase('sos', null, p_all => true)$$, 'invalid_scope', 'A6 SOS sans enfant : refusé');
select t.err($$select public.history_erase('web', '$$ || :'lea' || $$', p_periods => '[{"from":"x","to":"y"}]')$$, 'invalid_scope', 'A6 période illisible : refusé');
reset role;

-- =============================================================================
-- B — Aperçu (confirmation de la console) : rien n'est effacé
-- =============================================================================
select t.act(:'PA', false); set role authenticated;
select public.history_erase('sos', :'lea', p_ids => array[:'sos1']::uuid[], p_dry_run => true) as b1 \gset
reset role;
select t.ok((:'b1'::jsonb ->> 'count') = '1' and (:'b1'::jsonb -> 'linked' ->> 'photos') = '1'
            and (:'b1'::jsonb -> 'linked' ->> 'notes') = '2' and (:'b1'::jsonb -> 'linked' ->> 'positions') = '3'
            and (:'b1'::jsonb -> 'linked' ->> 'alerts')::int >= 1,
            'B1 aperçu : 1 SOS, avec 1 photo, 2 messages, 3 positions et ses alertes — ' || :'b1');
select t.ok(exists (select 1 from public.sos_events where id = :'sos1')
            and (select count(*) from public.audit_log where family_id = :'fd') = :audit0,
            'B2 l''aperçu n''efface rien et n''écrit rien au journal');

-- =============================================================================
-- C — SOS en cours refusé ; SOS clos effacé en cascade
-- =============================================================================
select t.act(:'PA', false); set role authenticated;
select public.history_erase('sos', :'lea', p_ids => array[:'sos1', :'sosa']::uuid[]) as c1 \gset
reset role;
select t.ok((:'c1'::jsonb ->> 'error') = 'sos_open' and exists (select 1 from public.sos_events where id = :'sos1')
            and exists (select 1 from public.sos_events where id = :'sosa'),
            'C1 sélection avec un SOS « Aide en route » : refus, RIEN n''est effacé');
select t.act(:'PA', false); set role authenticated;
select public.history_erase('locations', :'lea', p_all => false,
         p_ids => (select array_agg(id) from public.location_fixes where child_id = :'lea' and source = 'sos'
                    and captured_at > now() - interval '1 hour')) as c1b \gset
select public.history_erase('alerts', :'lea', p_ids => (select array_agg(id) from public.parent_alerts where source_id = :'sosa')) as c1c \gset
reset role;
select t.ok((:'c1b'::jsonb ->> 'error') = 'sos_open' and (:'c1c'::jsonb ->> 'error') = 'sos_open',
            'C1 positions et alerte du SOS en cours : refus');

select t.act(:'PA', false); set role authenticated;
select public.history_erase('sos', :'lea', p_ids => array[:'sos1']::uuid[]) as c2 \gset
reset role;
select t.ok((:'c2'::jsonb ->> 'deleted') = '1', 'C2 SOS clos effacé — ' || :'c2');
select t.ok(not exists (select 1 from public.sos_events where id = :'sos1')
            and not exists (select 1 from public.sos_notes where sos_id = :'sos1')
            and not exists (select 1 from public.sos_photos where id = :'ph1')
            and not exists (select 1 from app.sos_photo_blobs where photo_id = :'ph1')
            and not exists (select 1 from public.parent_alerts where source_table = 'sos_events' and source_id = :'sos1')
            and not exists (select 1 from app.sos_relay_outbox where sos_id = :'sos1'),
            'C3 cascade : messages, photos ET leur image (gardée en base, pas de Storage), alertes, relais : tout est parti');
select t.ok((select count(*) from public.location_fixes where child_id = :'lea' and source = 'sos') = 2,
            'C4 les 3 positions SOS de l''épisode effacé sont parties ; les 2 du SOS en cours restent');
select t.ok(not exists (select 1 from public.parent_alert_reads r left join public.parent_alerts a on a.id = r.alert_id where a.id is null)
            and not exists (select 1 from app.push_outbox o where o.alert_id is not null
                              and not exists (select 1 from public.parent_alerts a where a.id = o.alert_id))
            and not exists (select 1 from public.sos_photos p where not exists (select 1 from public.sos_events s where s.id = p.sos_id))
            and not exists (select 1 from app.sos_photo_blobs b where not exists (select 1 from public.sos_photos p where p.id = b.photo_id))
            and not exists (select 1 from public.parent_alerts a where a.source_table = 'sos_events'
                              and not exists (select 1 from public.sos_events s where s.id = a.source_id)),
            'C5 aucune ligne orpheline (lectures, file d''envoi, photos, images, alertes)');
select t.ok(exists (select 1 from public.sos_events where id = :'sosz')
            and (select count(*) from public.location_fixes where child_id = :'zoe') = 1,
            'C6 les données de l''autre famille sont intactes');

-- « Tout effacer » : les 7 autres SOS clos partent, le SOS en cours reste (compté).
select t.act(:'PA2', false); set role authenticated;
select public.history_erase('sos', :'lea', p_all => true) as c7 \gset
reset role;
select t.ok((:'c7'::jsonb ->> 'deleted') = '7' and (:'c7'::jsonb ->> 'kept') = '1'
            and (select count(*) from public.sos_events where child_id = :'lea') = 1
            and exists (select 1 from public.sos_events where id = :'sosa'),
            'C7 le co-parent efface « tout » : 7 SOS clos effacés, le SOS en cours est conservé (kept = 1)');

-- =============================================================================
-- D — Preuves d'accord et journal intacts ; ligne de transparence ajoutée
-- =============================================================================
select t.ok((select count(*) from public.consents where family_id = :'fd') = :consents0,
            'D1 les preuves d''accord (consents) sont intactes');
select t.ok((select count(*) from public.audit_log where family_id = :'fd') = :audit0 + 2
            and (select count(*) from public.audit_log where family_id = :'fd' and action = 'history.erased' and subject_child_id = :'lea') = 2,
            'D2 journal intact, et exactement une ligne « history.erased » ajoutée par effacement');
select t.ok((select detail from public.audit_log where family_id = :'fd' and action = 'history.erased' and actor_id = :'PA2')
              @> '{"kind":"sos","count":7,"scope":"all"}'::jsonb
            and (select detail::text from public.audit_log where family_id = :'fd' and action = 'history.erased' and actor_id = :'PA')
              !~ '48\.8|lost|call_me',
            'D3 la ligne dit quoi et combien, sans aucun contenu (ni position, ni message)');
select t.act(:'AL', true); set role authenticated;
select public.child_audit_log(10) as d4 \gset
reset role;
select t.ok((select count(*) from jsonb_array_elements(:'d4'::jsonb) e
              where e ->> 'action' = 'history.erased' and (e -> 'detail' ->> 'kind') = 'sos') = 2,
            'D4 Léa voit les deux effacements dans « Mon journal »');
select t.act(:'AH', true); set role authenticated;
select public.child_audit_log(50) as d5 \gset
reset role;
select t.ok(not exists (select 1 from jsonb_array_elements(:'d5'::jsonb) e where e ->> 'action' = 'history.erased'),
            'D5 Hugo ne voit pas les effacements qui concernent sa sœur');
select count(*) as audit1 from public.audit_log where family_id = :'fd' \gset
select t.act(:'PA', false); set role authenticated;
do $$ begin
  delete from public.audit_log where action = 'history.erased';
exception when others then null;   -- refus franc ou 0 ligne : les deux conviennent
end $$;
reset role;
select t.ok((select count(*) from public.audit_log where family_id = :'fd') = :audit1,
            'D6 le journal n''est pas effaçable par un parent (aucune ligne retirée)');

-- =============================================================================
-- E — Rien ne revient par l'appareil
-- =============================================================================
-- SOS effacé renvoyé tel quel (réponse perdue, nouvel essai) : ignoré.
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status, started_at)
values (:'sos1', :'fd', :'lea', :'dl', 'resolved', now() - interval '3 days') on conflict (id) do nothing;
select (public.sos_add_note(gen_random_uuid(), :'sos1', 'lost', null) ->> 'error') as e1n \gset
reset role;
select t.ok(not exists (select 1 from public.sos_events where id = :'sos1') and :'e1n' = 'not_allowed',
            'E1 SOS effacé renvoyé par l''appareil : ignoré ; un message en file pour lui : refusé');
-- Position SOS effacée renvoyée (position de repli répétée) : ignorée.
select t.act(:'AL', true); set role authenticated;
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, source)
values (:'fd', :'lea', :'dl', :'sosfix_at'::timestamptz, 48.85, 2.35, 'sos')
on conflict (device_id, captured_at) do nothing;
reset role;
select t.ok((select count(*) from public.location_fixes where child_id = :'lea' and source = 'sos') = 2,
            'E2 position SOS effacée renvoyée à l''identique : ignorée');
-- Un NOUVEAU SOS de l'enfant passe toujours, même après « tout effacer ».
select gen_random_uuid() as sosn \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sosn', :'fd', :'lea', :'dl', 'active');
reset role;
select t.ok(exists (select 1 from public.sos_events where id = :'sosn'), 'E3 un nouveau SOS de l''enfant est toujours reçu');

-- Positions : « tout effacer » (les positions des SOS en cours restent).
select t.act(:'PA', false); set role authenticated;
select public.history_erase('locations', :'lea', p_all => true) as e4 \gset
reset role;
select t.ok((:'e4'::jsonb ->> 'deleted') = '5' and (:'e4'::jsonb ->> 'kept') = '2'
            and (select count(*) from public.location_fixes where child_id = :'lea') = 2,
            'E4 positions « tout effacer » : 5 effacées, les 2 du SOS en cours conservées — ' || :'e4');
select t.act(:'AL', true); set role authenticated;
-- Renvoi d'une position effacée, et position d'AVANT l'effacement arrivée après (file hors ligne).
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, source)
values (:'fd', :'lea', :'dl', now() - interval '1 hour', 48.83, 2.33, 'periodic'),
       (:'fd', :'lea', :'dl', now() - interval '30 minutes', 48.84, 2.34, 'periodic')
on conflict (device_id, captured_at) do nothing;
reset role;
select t.ok((select count(*) from public.location_fixes where child_id = :'lea') = 2,
            'E5 après « tout effacer » : ni la position renvoyée, ni une position plus ancienne arrivée en retard');
select t.act(:'AL', true); set role authenticated;
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, source)
values (:'fd', :'lea', :'dl', now() + interval '1 second', 48.84, 2.34, 'periodic'),
       (:'fd', :'lea', :'dl', now() - interval '20 minutes', 48.84, 2.34, 'sos');
reset role;
select t.ok((select count(*) from public.location_fixes where child_id = :'lea') = 4,
            'E6 une nouvelle position est reçue ; une position SOS n''est jamais écartée par le plancher');
-- Appels : une sélection effacée, renvoyée (filigrane non avancé) : ignorée.
select to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as call_at
  from public.comm_events where child_id = :'lea' and counterparty_hash = :'corr1' \gset
select t.act(:'PA', false); set role authenticated;
select public.history_erase('calls', :'lea',
         p_ids => (select array_agg(id) from public.comm_events where child_id = :'lea' and counterparty_hash = :'corr1')) as e7 \gset
reset role;
select t.ok((:'e7'::jsonb ->> 'deleted') = '1', 'E7 un appel effacé (sélection)');
-- Seule porte d'entrée des appels depuis le LOT 38 : public.calls_report, avec l'accord de
-- Léa (posé ici par le banc, vieux de 3 jours). Un appel témoin, au même instant mais d'un
-- autre numéro, part dans le MÊME envoi : s'il arrive, c'est bien l'effacement qui écarte
-- l'autre, et non l'envoi qui n'a rien fait.
insert into public.call_sharing (device_id, family_id, child_id, active, since, basis, text_version, decision, decided_at)
values (:'dl', :'fd', :'lea', true, now() - interval '3 days', 'child_assent', app.legal_calls_version(), 'accepted', now() - interval '3 days');
set timezone = 'Pacific/Auckland';   -- un autre fuseau de session ne change pas la clé
select t.act(:'AL', true); set role authenticated;
select public.calls_report(:'dl', jsonb_build_array(
         jsonb_build_object('number', '06 39 98 25 01', 'direction', 'incoming', 'duration_ms', 30000, 'occurred_at', :'call_at'),
         jsonb_build_object('number', '06 39 98 25 03', 'direction', 'incoming', 'duration_ms', 30000, 'occurred_at', :'call_at'))) as e8 \gset
reset role;
reset timezone;
select t.ok((:'e8'::jsonb ->> 'status') = 'ok'
            and not exists (select 1 from public.comm_events where child_id = :'lea' and counterparty_hash = :'corr1')
            and exists (select 1 from public.comm_events where child_id = :'lea' and counterparty_hash = :'corr2')
            and exists (select 1 from public.comm_events where child_id = :'lea' and counterparty_hash = :'corr3')
            and (select count(*) from public.comm_events where child_id = :'lea') = 2,
            'E8 l''appel effacé renvoyé à l''identique par l''appareil : ignoré (l''autre appel reste, l''appel témoin arrive)');

-- =============================================================================
-- F — « Plus ancien que », périodes, demandes et commandes
-- =============================================================================
select t.act(:'PA', false); set role authenticated;
select public.history_erase('web', :'lea', p_older_than_days => 7) as f1 \gset
reset role;
select t.ok((:'f1'::jsonb ->> 'deleted') = '3' and (select count(*) from public.domain_events where child_id = :'lea') = 2,
            'F1 sites « plus ancien que 7 jours » : 3 effacés, 2 récents gardés');
select t.act(:'AL', true); set role authenticated;
insert into public.domain_events (family_id, child_id, device_id, domain, action, occurred_at)
values (:'fd', :'lea', :'dl', 'vieux.exemple', 'blocked', now() - interval '9 days'),
       (:'fd', :'lea', :'dl', 'neuf.exemple', 'blocked', now());
reset role;
select t.ok((select count(*) from public.domain_events where child_id = :'lea') = 3
            and not exists (select 1 from public.domain_events where domain = 'vieux.exemple'),
            'F2 un site daté d''avant la limite, arrivé après : ignoré ; un nouveau : reçu');
select t.act(:'PA', false); set role authenticated;
select public.history_erase('web', :'lea', p_periods => jsonb_build_array(jsonb_build_object(
         'from', now() - interval '36 hours', 'to', now() - interval '12 hours'))) as f3 \gset
reset role;
select t.ok((:'f3'::jsonb ->> 'deleted') = '1', 'F3 effacement par période (un jour de l''historique)');

-- Demandes : en attente protégée, validation d'une nouvelle appli en vigueur gardée.
insert into public.requests (family_id, child_id, device_id, kind, status, payload, decided_at)
values (:'fd', :'lea', :'dl', 'extra_time', 'approved', '{"minutes":15}', now() - interval '1 day'),
       (:'fd', :'lea', :'dl', 'unblock_app', 'approved', '{"reason":"new_app","package_name":"fr.exemple.jeu"}', now() - interval '1 day');
insert into public.requests (family_id, child_id, device_id, kind, status, payload)
values (:'fd', :'lea', :'dl', 'extra_time', 'pending', '{"minutes":5}') returning id as rq_pending \gset
select t.act(:'PA', false); set role authenticated;
select public.history_erase('requests', :'lea', p_ids => array[:'rq_pending']::uuid[]) as f4 \gset
select public.history_erase('requests', :'lea', p_all => true) as f5 \gset
reset role;
select t.ok((:'f4'::jsonb ->> 'error') = 'protected', 'F4 une demande EN ATTENTE ne s''efface pas');
select t.ok((:'f5'::jsonb ->> 'deleted') = '2' and (:'f5'::jsonb ->> 'hidden_approvals') = '1' and (:'f5'::jsonb ->> 'kept') = '1'
            and exists (select 1 from public.requests where child_id = :'lea' and payload ->> 'reason' = 'new_app' and history_hidden_at is not null),
            'F5 « tout » : la demande traitée part, la validation d''appli est retirée de l''historique (autorisation gardée), la demande en attente reste');

-- Alertes de toute la famille : celles du SOS en cours restent.
select t.act(:'PA', false); set role authenticated;
select public.history_erase('alerts', null, :'fd', p_all => true) as f6 \gset
reset role;
select t.ok((:'f6'::jsonb ->> 'kept')::int >= 1
            and exists (select 1 from public.parent_alerts where source_id = :'sosa')
            and not exists (select 1 from public.parent_alerts a where a.family_id = :'fd'
                              and not (a.source_table = 'sos_events' and a.source_id in (:'sosa', :'sosn'))),
            'F6 alertes « tout » (famille) : seules celles des SOS en cours restent — ' || :'f6');

-- =============================================================================
-- G — Plus aucune suppression directe (elle serait silencieuse)
-- =============================================================================
select t.act(:'PA', false); set role authenticated;
select t.err($$delete from public.domain_events where child_id = '$$ || :'lea' || $$'$$, 'permission denied', 'G1 journal des sites : pas de DELETE direct');
select t.err($$delete from public.commands where child_id = '$$ || :'lea' || $$'$$, 'permission denied', 'G1 commandes : pas de DELETE direct');
select t.err($$delete from public.safety_signals where child_id = '$$ || :'lea' || $$'$$, 'permission denied', 'G1 bien-être : pas de DELETE direct');
select t.err($$delete from public.location_fixes where child_id = '$$ || :'lea' || $$'$$, 'permission denied', 'G1 positions : pas de DELETE direct');
reset role;

-- --- Nettoyage ------------------------------------------------------------------------
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.sos_events,public.sos_notes,public.parent_alerts,public.parent_alert_reads,app.push_outbox,app.sos_relay_outbox,public.sos_photos,app.sos_photo_blobs,public.location_fixes,public.domain_events,public.comm_events,public.call_sharing,public.requests,public.consents,app.erased_keys,app.erase_floors}'
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id in (:'fd', :'fm');
delete from auth.users where id in (:'PA', :'PA2', :'PB', :'AL', :'AH', :'AZ');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'PA', :'PA2', :'PB', :'AL', :'AH', :'AZ', :'fd', :'fm', :'lea', :'hugo', :'zoe', :'dl', :'dh', :'dz']::uuid[]) \gset
select t.ok(:'restes' = '',
            'L25 nettoyage : plus aucune ligne des tables écrites par le fichier ne référence ses familles, enfants, appareils et comptes'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
