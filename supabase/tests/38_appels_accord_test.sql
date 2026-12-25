-- =============================================================================
-- Tests LOT 38 — Appels : l'accord de l'enfant, et le numéro entier jamais gardé.
-- Migrations 0096 (numéros) et 0097 (accord). Document : docs/26-APPELS-ACCORD.md.
--   A  numéros : une seule écriture, liste fermée d'urgence et d'aide, secret, 4 derniers chiffres
--   B  une seule porte d'entrée pour les appels
--   C  demande du parent : textes, une seule en attente, « reçue », annulée, limites
--   D  droits : autre famille, appareil de l'enfant, anonyme
--   E  réponse de l'enfant : accord, refus, retrait (jamais limité), rejeu, textes
--   F  envoi : rien sans accord, plancher, futur, illisibles, urgence et aide
--   G  le numéro entier n'est nulle part ; ses 4 derniers chiffres dans une seule colonne
--   H  arrêt par le parent, arrêt ignoré du téléphone, nouvel appairage
--   I  âge : 15 ans, date de naissance corrigée
--   J  ancienne application : rien ne change pour elle
--   K  journal, registre des accords, export, conservation
-- Lancé par run.sh (4c terdecies) après les tests des lots précédents ; réutilise
-- t.act / t.ok / t.err / t.errstate / t.leftovers ; crée ses propres acteurs.
-- Données fictives : « DURAND 38 » (Léa 9 ans, Hugo 16 ans), « MARTIN 38 » (Zoé,
-- 12 ans), numéros de la plage réservée à la fiction (06 39 98 xx xx).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set P  '38000000-0000-0000-0000-000000000011'
\set P2 '38000000-0000-0000-0000-000000000012'
\set PX '38000000-0000-0000-0000-000000000013'
\set AL '38000000-0000-0000-0000-000000000014'
\set AH '38000000-0000-0000-0000-000000000015'
\set AZ '38000000-0000-0000-0000-000000000016'
\set AN '38000000-0000-0000-0000-000000000017'

-- Un appel tel que le téléphone l'envoie.
create or replace function t.appel(p_numero text, p_direction text, p_quand timestamptz, p_duree bigint default 30000)
returns jsonb language sql stable as $$
  select jsonb_build_object('number', p_numero, 'direction', p_direction, 'duration_ms', p_duree,
                            'occurred_at', to_char(p_quand at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
$$;
-- Tables (tous les schémas du projet) où une ligne contient ce motif.
create or replace function t.traces(p_motif text)
returns text language plpgsql as $$
declare r record; n bigint; v text := '';
begin
  for r in select schemaname, tablename from pg_tables where schemaname in ('public', 'app', 'net', 'auth') order by 1, 2 loop
    execute format('select count(*) from %I.%I x where to_jsonb(x)::text ~ $1', r.schemaname, r.tablename) into n using p_motif;
    if n > 0 then v := v || format('%s.%s=%s ', r.schemaname, r.tablename, n); end if;
  end loop;
  return v;
end $$;
-- Colonnes de texte (mêmes schémas) dont une ligne vaut exactement cette valeur.
create or replace function t.colonnes(p_valeur text)
returns text language plpgsql as $$
declare r record; c text; v text := '';
begin
  for r in select schemaname, tablename from pg_tables where schemaname in ('public', 'app', 'net', 'auth') order by 1, 2 loop
    for c in execute format('select distinct e.key from %I.%I x cross join lateral jsonb_each(to_jsonb(x)) e where e.value = to_jsonb($1) order by 1', r.schemaname, r.tablename) using p_valeur loop
      v := v || format('%s.%s.%s ', r.schemaname, r.tablename, c);
    end loop;
  end loop;
  return v;
end $$;
-- Tout ce que la base dit d'un envoi refusé (message, détail, contexte ; NULL s'il
-- réussit). Les valeurs passent en paramètres, comme avec l'API.
create or replace function t.refus_envoi(p_device uuid, p_calls jsonb)
returns text language plpgsql as $$
declare v_detail text; v_hint text; v_context text;
begin
  perform public.calls_report(p_device, p_calls);
  return null;
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail, v_hint = pg_exception_hint, v_context = pg_exception_context;
  return concat_ws(' | ', sqlerrm, v_detail, v_hint, v_context);
end $$;
grant execute on all functions in schema t to public;

insert into auth.users (id, email, is_anonymous) values
  (:'P', 'parent-38@exemple.fr', false), (:'P2', 'parent2-38@exemple.fr', false), (:'PX', 'autre-38@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true), (:'AH', true), (:'AZ', true), (:'AN', true);

select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 38'))->>'id' as fam \gset
insert into public.children (family_id, display_name, age_profile) values (:'fam', 'Léa', 'young_child') returning id as lea \gset
insert into public.children (family_id, display_name, age_profile) values (:'fam', 'Hugo', 'teen') returning id as hugo \gset
-- Textes d'AVANT le partage des appels, attestés pour les deux enfants.
select public.child_attest(c.id, '{"parental_authority":true,"child_informed":true,"version":"2026-12-12"}'::jsonb)
  from public.children c where c.family_id = :'fam' \g /dev/null
reset role;
delete from public.consents where family_id = :'fam' and version > '2026-12-12';
insert into public.memberships (family_id, user_id, role) values (:'fam', :'P2', 'parent');
select t.act(:'PX', false); set role authenticated;
select (public.create_family('MARTIN 38'))->>'id' as famx \gset
insert into public.children (family_id, display_name, age_profile) values (:'famx', 'Zoé', 'preteen') returning id as zoe \gset
reset role;

-- =============================================================================
-- A — Numéros
-- =============================================================================
-- TABLE COMMUNE avec l'application enfant : ProtectedNumbersTest.kt relit ces lignes et
-- vérifie que le téléphone donne les MÊMES résultats. (écriture, forme unique, protégé)
create temp table ecritures (ecriture text, forme text, protege boolean);
insert into ecritures (ecriture, forme, protege) values
  -- début de la table commune
  ('0639980001', '+33639980001', false),
  ('+33639980001', '+33639980001', false),
  ('0033639980001', '+33639980001', false),
  ('33639980001', '+33639980001', false),
  ('+33 6 39 98 00 01', '+33639980001', false),
  ('06.39.98.00.01', '+33639980001', false),
  ('06-39-98-00-01', '+33639980001', false),
  ('+33 (0)6 39 98 00 01', '+33639980001', false),
  ('0033 (0)6 39 98 00 01', '+33639980001', false),
  ('tel:+33-6-39-98-00-01', '+33639980001', false),
  ('sip:+33639980001@operateur.exemple;user=phone', '+33639980001', false),
  ('#31#0639980001', '+33639980001', false),
  ('*31#0639980001', '+33639980001', false),
  ('0639980001,,12', '+33639980001', false),
  ('0639980001#', '+33639980001', false),
  ('+262639980001', '+33639980001', false),
  ('+442079460001', '+442079460001', false),
  ('0044 20 7946 0001', '+442079460001', false),
  ('SIP:Lea.Durand@Exemple.fr', 'lea.durand@exemple.fr', false),
  ('٠٦٣٩٩٨٠٠٠١', '+33639980001', false),
  ('1014', '1014', false),
  ('112', '112', true),
  (' 112 ', '112', true),
  ('+112', '112', true),
  ('+33112', '112', true),
  ('0033 112', '112', true),
  ('#31#112', '112', true),
  ('112#', '112', true),
  ('tel:112', '112', true),
  ('sip:112@operateur.exemple', '112', true),
  ('١١٢', '112', true),
  ('15', '15', true),
  ('+3315', '15', true),
  ('17', '17', true),
  ('18', '18', true),
  ('114', '114', true),
  ('115', '115', true),
  ('119', '119', true),
  ('191', '191', true),
  ('196', '196', true),
  ('197', '197', true),
  ('116 000', '116000', true),
  ('+116000', '116000', true),
  ('+33116006', '116006', true),
  ('116006', '116006', true),
  ('116111', '116111', true),
  ('116 117', '116117', true),
  ('3018', '3018', true),
  ('30 18', '3018', true),
  ('3020', '3020', true),
  ('3114', '3114', true),
  ('+333114', '3114', true),
  ('+3114', '3114', true),
  ('39 19', '3919', true),
  ('0 800 235 236', '+33800235236', true),
  ('+33 800 235 236', '+33800235236', true),
  ('0033800235236', '+33800235236', true),
  ('800235236', '800235236', true),
  ('0 800 112 112', '+33800112112', true),
  ('+33800112112', '+33800112112', true),
  ('+33 800 112 112', '+33800112112', true),
  ('0033800112112', '+33800112112', true),
  ('0033 800 11 21 12', '+33800112112', true),
  ('1120', '1120', false),
  ('3115', '3115', false),
  ('0639983114', '+33639983114', false),
  ('08002352361', '08002352361', false),
  -- fin de la table commune
  ('', null, false), ('   ', null, false), ('-1', null, false), ('-2', null, false), ('-3', null, false), ('#', null, false), ('+', null, false), ('@exemple.fr', null, false), (null, null, false);
grant select on ecritures to public;

select t.ok(coalesce(string_agg(format('%L -> %L au lieu de %L', ecriture, app.call_number_normalize(ecriture), forme), ' ; '), '') = '',
            'A1 une seule écriture par numéro (0, 0033, +33, espaces, outre-mer, #31#, tel:, sip:) '
            || coalesce(string_agg(format('%L -> %L au lieu de %L', ecriture, app.call_number_normalize(ecriture), forme), ' ; '), ''))
  from ecritures where app.call_number_normalize(ecriture) is distinct from forme;
select t.ok(coalesce(string_agg(ecriture, ' ; '), '') = '',
            'A2 numéros d''urgence et d''aide reconnus dans toutes leurs écritures, et eux seuls ' || coalesce(string_agg(ecriture, ' ; '), ''))
  from ecritures where app.call_number_protected(app.call_number_normalize(ecriture)) is distinct from protege;
select t.ok((select count(distinct app.call_number_normalize(ecriture)) from ecritures
              where protege and app.call_number_normalize(ecriture) <> '800235236') = 20,
            'A2 … la liste fermée compte 20 numéros, tous essayés');

select t.ok((select count(*) from app.call_hash_config) = 1
            and (select hmac_secret ~ '^[0-9a-f]{64}$' from app.call_hash_config),
            'A3 le secret existe, une seule ligne, 32 octets tirés au hasard');
select t.err($$update app.call_hash_config set hmac_secret = repeat('0', 64)$$, 'call_hash_secret_immutable', 'A4 le secret ne se change pas');
select t.err($$delete from app.call_hash_config$$, 'call_hash_secret_immutable', 'A4 … ne se supprime pas');
select t.err($$truncate app.call_hash_config$$, 'call_hash_secret_immutable', 'A4 … ne se vide pas');
select t.err($$insert into app.call_hash_config (id, hmac_secret) values (false, repeat('0', 64))$$, 'violates check constraint', 'A4 … pas de deuxième ligne');
set role anon;
select t.errstate('select hmac_secret from app.call_hash_config', '42501', 'A5 secret illisible (anonyme)');
reset role;
select t.act(:'P', false); set role authenticated;
select t.errstate('select hmac_secret from app.call_hash_config', '42501', 'A5 secret illisible (parent connecté)');
select t.errstate($$select app.call_counterparty_code('38000000-0000-0000-0000-0000000000ff', '+33639980001')$$, '42501',
                  'A5 un client ne peut pas demander le code d''un numéro (sinon il les essaierait tous)');
reset role;
set role service_role;
select t.errstate('select hmac_secret from app.call_hash_config', '42501', 'A5 secret illisible (rôle de service)');
reset role;

select app.call_counterparty_code(:'fam', '+33639980001') as code1 \gset
select t.ok(:'code1' ~ '^[0-9a-f]{64}$' and app.call_counterparty_code(:'fam', '+33639980001') = :'code1',
            'A6 code stable de 64 caractères');
select t.ok(app.call_counterparty_code(:'famx', '+33639980001') <> :'code1', 'A6 … différent dans une autre famille');
select t.ok(app.call_counterparty_code(:'fam', '+33639980002') <> :'code1', 'A6 … différent pour un autre numéro');
select t.ok(app.call_counterparty_code(:'fam', null) is null, 'A6 … aucun code pour un numéro masqué');
select t.ok(not exists (select 1 from (values ('+33639980001'), ('0639980001'), ('33639980001')) v(n)
                         where encode(extensions.digest(v.n, 'sha256'), 'hex') = :'code1'
                            or encode(extensions.digest(:'fam' || v.n, 'sha256'), 'hex') = :'code1'),
            'A7 le code n''est pas une simple empreinte du numéro : sans le secret, on ne peut pas le retrouver');

-- Les 4 derniers chiffres, seulement s'ils ne trahissent ni le numéro entier ni un service.
create temp table fins (ecriture text, fin text);
insert into fins values
  ('0639980001', '0001'), ('+33 6 39 98 00 01', '0001'), ('0033639980001', '0001'), ('tel:+33-6-39-98-00-01', '0001'),
  ('#31#0639980001', '0001'), ('sip:+33639980001@operateur.exemple', '0001'), ('٠٦٣٩٩٨٠٠٠١', '0001'),
  ('0639980001,,4321', '0001'),                                 -- les chiffres composés pendant l'appel n'en font pas partie
  ('+442079460001', '0001'), ('0044 20 7946 0002', '0002'),     -- étranger
  ('12345678', '5678'),                                         -- 8 chiffres : il en reste 4 de cachés
  ('1234567', null), ('+1234567', null), ('118000', null), ('1014', null), ('888', null), ('3115', null), ('1120', null),
  ('0 800 000 000', null), ('+33 899 00 00 00', null), ('800000000', null), ('08002352361', null),   -- numéros en 08 : des services
  ('*21*0639980001#', null),                                    -- code de service
  ('SIP:Lea.Durand@Exemple.fr', null), ('lea12345678@exemple.fr', null),    -- adresses d'appel par Internet
  ('-2', null), ('', null), (null, null);                       -- masqué
grant select on fins to public;
select t.ok(coalesce(string_agg(format('%L -> %L au lieu de %L', ecriture, app.call_number_last4(app.call_number_normalize(ecriture)), fin), ' ; '), '') = '',
            'A8 4 derniers chiffres : numéro d''au moins 8 chiffres, français ou étranger ; aucun chiffre s''il est court, en 08, masqué ou remplacé par une adresse '
            || coalesce(string_agg(format('%L -> %L au lieu de %L', ecriture, app.call_number_last4(app.call_number_normalize(ecriture)), fin), ' ; '), ''))
  from fins where app.call_number_last4(app.call_number_normalize(ecriture)) is distinct from fin;
select t.ok(coalesce(string_agg(ecriture, ' ; '), '') = '',
            'A8 … jamais un chiffre d''un numéro d''urgence ou d''aide, même si la liste fermée était contournée ' || coalesce(string_agg(ecriture, ' ; '), ''))
  from ecritures where protege and app.call_number_last4(app.call_number_normalize(ecriture)) is not null;

-- =============================================================================
-- B — Une seule porte d'entrée
-- =============================================================================
select t.act(:'P', false); set role authenticated;
select (public.pairing_start(:'fam', :'lea'))->>'code' as code_l \gset
select (public.pairing_start(:'fam', :'hugo'))->>'code' as code_h \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"SM-E2E01"}'::jsonb) ->> 'device_id' as dl \gset
reset role;
select t.act(:'AH', true); set role authenticated;
select public.pairing_complete(:'code_h', '{"platform":"android","model":"SM-E2E01"}'::jsonb) ->> 'device_id' as dh \gset
reset role;
select t.ok(:'dl' is not null and :'dh' is not null, 'L38 mise en place : Léa et Hugo appairés');

select t.act(:'AL', true); set role authenticated;
select t.errstate(format('insert into public.comm_events (family_id, child_id, device_id, direction, counterparty_hash, occurred_at)
                          values (%L, %L, %L, %L, %L, now())', :'fam', :'lea', :'dl', 'incoming', repeat('a', 64)), '42501',
                  'B1 l''appareil n''écrit plus directement un appel');
select t.errstate('update public.comm_events set duration_ms = 0', '42501', 'B1 … ni ne le modifie');
reset role;
select t.act(:'P', false); set role authenticated;
select t.errstate(format('insert into public.comm_events (family_id, child_id, device_id, direction, occurred_at)
                          values (%L, %L, %L, %L, now())', :'fam', :'lea', :'dl', 'incoming'), '42501', 'B1 … un parent non plus');
reset role;
select t.ok(not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'comm_events' and cmd in ('INSERT', 'UPDATE', 'ALL') and permissive = 'PERMISSIVE'),
            'B2 plus aucune règle n''autorise une écriture directe');
select t.err(format('insert into public.comm_events (family_id, child_id, device_id, direction, counterparty_hash, occurred_at)
                     values (%L, %L, %L, %L, %L, now())', :'fam', :'lea', :'dl', 'incoming', '0639980001'), 'comm_events_counterparty_code',
             'B3 même le propriétaire de la base ne peut pas ranger un numéro en clair à la place du code');
select t.err(format('insert into public.comm_events (family_id, child_id, device_id, direction, counterparty_hash, counterparty_last4, occurred_at)
                     values (%L, %L, %L, %L, %L, %L, now())', :'fam', :'lea', :'dl', 'incoming', repeat('a', 64), fin), 'comm_events_counterparty_last4',
             'B3 … ni plus ou moins de 4 chiffres dans la colonne prévue pour eux : ' || fin)
  from unnest(array['0639980001', '80001', '001', '+001', '00a1']) fin;
select t.err(format('insert into public.comm_events (family_id, child_id, device_id, direction, counterparty_last4, occurred_at)
                     values (%L, %L, %L, %L, %L, now())', :'fam', :'lea', :'dl', 'incoming', '0001'), 'comm_events_counterparty_last4',
             'B3 … ni des chiffres pour un numéro masqué');

-- =============================================================================
-- C — Demande du parent
-- =============================================================================
-- Un seul endroit simule la mise à jour des textes (0098) si elle n'est pas encore là.
select pg_get_functiondef('app.legal_version()'::regprocedure) as def_textes, app.legal_version() as textes \gset

select t.act(:'P', false); set role authenticated;
select t.err(format('select public.calls_consent_request(%L)', :'lea'), 'calls_terms_required',
             'C1 moins de 15 ans, textes d''avant le partage des appels : pas de demande');
select t.ok((public.calls_consent_view(:'lea') ->> 'terms_ok') = 'false' and (public.calls_consent_view(:'lea') ->> 'basis') = 'child_assent'
            and (public.calls_consent_view(:'lea') -> 'request') = 'null'::jsonb, 'C1 … la console le sait');
reset role;
do $$ begin
  if app.legal_version() < app.legal_calls_version() then
    execute format('create or replace function app.legal_version() returns text language sql immutable set search_path = '''' as %L',
                   format('select %L::text', app.legal_calls_version()));
  end if;
end $$;
discard plans;
select t.ok(app.has_parental_attestation(:'lea') and app.has_current_attestation(:'lea') and app.has_telegram_attestation(:'lea')
            and app.relay_telegram_terms_ok(:'fam') and not app.has_calls_attestation(:'lea'),
            'C1 nouveaux textes : l''attestation d''avant garde l''appairage et les alertes SOS (SMS, CallMeBot, Telegram) ; seuls les appels attendent');
select t.act(:'P', false); set role authenticated;
select public.child_attest(:'lea', jsonb_build_object('parental_authority', true, 'child_informed', true,
                                                      'version', app.legal_calls_version())) \g /dev/null
select public.calls_consent_view(:'lea') as c1 \gset
select t.ok((:'c1'::jsonb ->> 'terms_ok') = 'true' and jsonb_array_length(:'c1'::jsonb -> 'phones') = 1
            and (:'c1'::jsonb #>> '{phones,0,supported}') = 'false' and (:'c1'::jsonb #>> '{phones,0,sharing}') = 'off',
            'C2 textes attestés ; téléphone appairé, coupé, et trop ancien tant qu''il n''a rien lu');
reset role;

select t.act(:'PX', false); set role authenticated;
select public.child_attest(:'zoe', jsonb_build_object('parental_authority', true, 'child_informed', true,
                                                      'version', app.legal_calls_version())) \g /dev/null
select t.err(format('select public.calls_consent_request(%L)', :'zoe'), 'calls_no_phone', 'C3 aucun téléphone appairé : pas de demande');
reset role;

select t.act(:'P', false); set role authenticated;
select public.calls_consent_request(:'lea') as c4 \gset
select t.ok((:'c4'::jsonb #>> '{request,status}') = 'pending' and (:'c4'::jsonb #>> '{request,received_at}') is null,
            'C4 demande envoyée, pas encore reçue');
reset role;
select t.act(:'P2', false); set role authenticated;
select t.err(format('select public.calls_consent_request(%L)', :'lea'), 'calls_request_pending', 'C5 une seule demande en attente, même par l''autre parent');
reset role;
select t.act(:'AL', true); set role authenticated;
select public.calls_consent_sync(:'dl', false) as c6 \gset
reset role;
select received_at as recue from public.call_consent_requests where child_id = :'lea' \gset
select t.ok((:'c6'::jsonb ->> 'sharing') = 'off' and (:'c6'::jsonb #>> '{request,id}') = (:'c4'::jsonb #>> '{request,id}')
            and :'recue' <> '', 'C6 le téléphone lit la demande : « reçue », avec la date de cette lecture');
select t.act(:'AL', true); set role authenticated;
select public.calls_consent_sync(:'dl', false) \g /dev/null
reset role;
select t.ok((select received_at = :'recue'::timestamptz from public.call_consent_requests where child_id = :'lea'), 'C6 … une relecture ne change pas la date');
select t.act(:'P', false); set role authenticated;
select public.calls_consent_view(:'lea') as c7 \gset
select t.ok((:'c7'::jsonb #>> '{phones,0,supported}') = 'true' and (:'c7'::jsonb #>> '{phones,0,can_read}') = 'false'
            and (:'c7'::jsonb #>> '{request,received_at}') is not null, 'C7 la console voit : reçue, autorisation Android absente');
-- Annuler : pas d'attente avant une nouvelle demande, mais trois demandes par jour au plus.
select t.ok((public.calls_consent_stop(:'lea') #>> '{request,status}') = 'cancelled', 'C8 le parent annule sa demande');
select t.ok((public.calls_consent_view(:'lea') -> 'next_request_at') = 'null'::jsonb, 'C8 … une annulation n''ouvre pas de délai');
select public.calls_consent_request(:'lea') \g /dev/null
select public.calls_consent_stop(:'lea') \g /dev/null
select public.calls_consent_request(:'lea') \g /dev/null
select public.calls_consent_stop(:'lea') \g /dev/null
select t.err(format('select public.calls_consent_request(%L)', :'lea'), 'too_many_requests', 'C9 pas plus de trois demandes par jour : l''enfant n''est pas harcelé');
select t.ok((public.calls_consent_stop(:'lea') #>> '{request,status}') = 'cancelled', 'C10 arrêter quand il n''y a rien : sans effet');
reset role;
select t.ok((select count(*) from public.audit_log where subject_child_id = :'lea' and action = 'calls.requested') = 3
            and (select count(*) from public.audit_log where subject_child_id = :'lea' and action = 'calls.cancelled') = 3
            and not exists (select 1 from public.consents where child_id = :'lea' and purpose = 'call_details'),
            'C10 … journal : 3 demandes, 3 annulations, rien de plus ; aucun accord inscrit');
update public.call_consent_requests set requested_at = requested_at - interval '2 days', received_at = received_at - interval '2 days',
       answered_at = answered_at - interval '2 days' where child_id = :'lea';

-- =============================================================================
-- D — Droits
-- =============================================================================
set role anon;
select t.errstate(format('select public.calls_consent_view(%L)', :'lea'), '42501', 'D1 anonyme : aucune RPC (voir)');
select t.errstate(format('select public.calls_consent_request(%L)', :'lea'), '42501', 'D1 … (demander)');
select t.errstate(format('select public.calls_consent_stop(%L)', :'lea'), '42501', 'D1 … (arrêter)');
select t.errstate(format('select public.calls_consent_sync(%L)', :'dl'), '42501', 'D1 … (lire)');
select t.errstate(format('select public.calls_consent_answer(%L, true)', :'dl'), '42501', 'D1 … (répondre)');
select t.errstate(format('select public.calls_report(%L, ''[]'')', :'dl'), '42501', 'D1 … (envoyer)');
select t.errstate('select * from public.call_sharing', '42501', 'D1 … ni les tables');
select t.errstate('select * from public.call_consent_requests', '42501', 'D1 … ni les demandes');
reset role;
select t.act(:'PX', false); set role authenticated;
select t.err(format('select public.calls_consent_view(%L)', :'lea'), 'forbidden', 'D2 parent d''une autre famille : ne voit pas');
select t.err(format('select public.calls_consent_request(%L)', :'lea'), 'forbidden', 'D2 … ne demande pas');
select t.err(format('select public.calls_consent_stop(%L)', :'lea'), 'forbidden', 'D2 … n''arrête pas');
select t.ok((select count(*) from public.call_sharing) = 0 and (select count(*) from public.call_consent_requests) = 0, 'D2 … ne lit rien dans les tables');
reset role;
select t.act(:'P', false); set role authenticated;
select t.err(format('select public.calls_consent_answer(%L, true, null, 9, app.legal_calls_version())', :'dl'), 'device_required',
             'D3 un parent ne peut PAS accepter à la place de l''enfant');
select t.err(format('select public.calls_consent_sync(%L, true)', :'dl'), 'device_required', 'D3 … ni se faire passer pour le téléphone');
select t.err(format('select public.calls_report(%L, ''[]'')', :'dl'), 'device_required', 'D3 … ni envoyer des appels');
select t.errstate(format('update public.call_sharing set active = true where child_id = %L', :'lea'), '42501', 'D3 … ni écrire dans la table');
select t.errstate(format('insert into public.call_consent_requests (family_id, child_id) values (%L, %L)', :'fam', :'lea'), '42501', 'D3 … ni créer une demande sans la RPC');
reset role;
select t.act(:'AH', true); set role authenticated;
select t.err(format('select public.calls_consent_answer(%L, true, null, 9, app.legal_calls_version())', :'dl'), 'device_required', 'D4 le téléphone d''Hugo ne répond pas pour Léa');
select t.err(format('select public.calls_report(%L, ''[]'')', :'dl'), 'device_required', 'D4 … n''envoie pas pour elle');
select t.err(format('select public.calls_consent_view(%L)', :'hugo'), 'adult_account_required', 'D4 un téléphone n''a pas la vue du parent');
select t.err(format('select public.calls_consent_request(%L)', :'hugo'), 'adult_account_required', 'D4 … ne crée pas de demande');
select t.err(format('select public.calls_consent_stop(%L)', :'hugo'), 'adult_account_required', 'D4 … ni d''arrêt au nom du parent');
select t.ok((select count(*) from public.call_sharing where child_id = :'lea') = 0 and (select count(*) from public.call_consent_requests where child_id = :'lea') = 0,
            'D4 … ne lit rien de Léa');
select t.errstate(format('update public.call_sharing set active = true where device_id = %L', :'dh'), '42501', 'D4 … n''écrit pas dans la table');
reset role;

-- =============================================================================
-- E — Réponse de l'enfant
-- =============================================================================
select t.act(:'AL', true); set role authenticated;
select t.ok((public.calls_report(:'dl', jsonb_build_array(t.appel('0639983801', 'incoming', now()))) ->> 'status') = 'not_shared',
            'E1 sans accord, un envoi est écarté');
reset role;
select t.ok(not exists (select 1 from public.comm_events where child_id = :'lea'), 'E1 … et rien n''est enregistré');

-- Textes trop anciens, absents, ou inconnus du serveur ; attestation absente.
select t.act(:'AH', true); set role authenticated;
select t.ok((public.calls_consent_answer(:'dh', true, null, 0, '2026-12-12') ->> 'result') = 'update_required', 'E2 application montrant des textes d''avant le partage : pas d''accord');
select t.ok((public.calls_consent_answer(:'dh', true) ->> 'result') = 'update_required', 'E2 … sans version de textes : pas d''accord');
select t.ok((public.calls_consent_answer(:'dh', true, null, 0, '2030-01-01') ->> 'result') = 'update_required', 'E2 … version inconnue du serveur : pas d''accord');
select t.err(format('select public.calls_consent_answer(%L, null)', :'dh'), 'missing_params', 'E2 … réponse absente : erreur');
reset role;
select t.ok(not exists (select 1 from public.call_sharing where child_id = :'hugo' and active)
            and not exists (select 1 from public.consents where child_id = :'hugo' and purpose = 'call_details'), 'E2 … rien n''est inscrit');

-- Accord en réponse à une demande.
select t.act(:'P', false); set role authenticated;
select (public.calls_consent_request(:'lea') #>> '{request,id}') as dem1 \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select (public.calls_consent_sync(:'dl', true) ->> 'stops')::int as arrets \gset
select public.calls_consent_answer(:'dl', true, :'dem1', :arrets, app.legal_calls_version(), repeat('ab', 32)) as e3 \gset
reset role;
select since as depuis1 from public.call_sharing where device_id = :'dl' \gset
select t.ok((:'e3'::jsonb ->> 'result') = 'ok' and (:'e3'::jsonb ->> 'sharing') = 'on' and (:'e3'::jsonb -> 'request') = 'null'::jsonb
            and (select status = 'accepted' and answered_at is not null from public.call_consent_requests where id = :'dem1')
            and now() - :'depuis1'::timestamptz < interval '1 minute', 'E3 Léa accepte : partage en cours, demande fermée, plancher à l''heure du serveur');
select t.ok((select count(*) = 1 and bool_and(granted and basis = 'child_assent' and source = 'rpc' and device_id is null
                                              and version = app.legal_calls_version() and text_hash = repeat('ab', 32))
               from public.consents where child_id = :'lea' and purpose = 'call_details'),
            'E3 … inscrit au registre : finalité « call_details », accord de l''enfant, version et empreinte du texte, sans appareil');
select t.act(:'AL', true); set role authenticated;
select public.calls_consent_answer(:'dl', true, :'dem1', :arrets, app.legal_calls_version()) \g /dev/null
reset role;
select t.ok((select since = :'depuis1'::timestamptz from public.call_sharing where device_id = :'dl')
            and (select count(*) from public.consents where child_id = :'lea' and purpose = 'call_details') = 1
            and (select count(*) from public.audit_log where subject_child_id = :'lea' and action = 'calls.accepted') = 1,
            'E4 le même accord renvoyé (réponse perdue) : aucun doublon, le plancher ne bouge pas');
select t.act(:'P', false); set role authenticated;
select t.err(format('select public.calls_consent_request(%L)', :'lea'), 'calls_already_shared', 'E5 déjà partagé : pas de nouvelle demande');
select t.ok((public.calls_consent_view(:'lea') #>> '{phones,0,sharing}') = 'on' and (public.calls_consent_view(:'lea') #>> '{phones,0,can_read}') = 'true'
            and (public.calls_consent_view(:'lea') #>> '{phones,0,since}') is not null, 'E5 … la console voit le partage et sa date');
reset role;

-- Retrait, rejeu, délai de 7 jours.
select t.act(:'AL', true); set role authenticated;
select public.calls_consent_answer(:'dl', false, null, 0, app.legal_calls_version()) as e6 \gset
select public.calls_consent_answer(:'dl', false, null, 0, app.legal_calls_version()) \g /dev/null
select t.ok((public.calls_report(:'dl', jsonb_build_array(t.appel('0639983801', 'incoming', now()))) ->> 'status') = 'not_shared', 'E6 retrait : arrêt immédiat des envois');
reset role;
select t.ok((:'e6'::jsonb ->> 'sharing') = 'off' and (:'e6'::jsonb ->> 'decision') = 'withdrawn'
            and (select count(*) from public.consents where child_id = :'lea' and purpose = 'call_details' and not granted and source = 'deactivation' and basis = 'child_assent') = 1
            and (select count(*) from public.audit_log where subject_child_id = :'lea' and action = 'calls.withdrawn') = 1
            and not exists (select 1 from public.comm_events where child_id = :'lea'),
            'E6 … un seul retrait inscrit même s''il est renvoyé, aucun appel reçu');
select t.act(:'P', false); set role authenticated;
select t.err(format('select public.calls_consent_request(%L)', :'lea'), 'calls_request_too_soon', 'E7 après un retrait : 7 jours avant une nouvelle demande');
select t.ok((public.calls_consent_view(:'lea') ->> 'next_request_at')::timestamptz between now() + interval '6 days 23 hours' and now() + interval '7 days',
            'E7 … la date est annoncée au parent');
reset role;
update public.consents set created_at = created_at - interval '7 days 1 minute' where child_id = :'lea' and purpose = 'call_details';
update public.call_consent_requests set requested_at = requested_at - interval '8 days' where child_id = :'lea';
select t.act(:'P', false); set role authenticated;
select (public.calls_consent_request(:'lea') #>> '{request,id}') as dem2 \gset
reset role;
select t.ok(:'dem2' <> '', 'E7 … puis une nouvelle demande est possible');

-- Refus d'une demande.
select t.act(:'AL', true); set role authenticated;
select public.calls_consent_answer(:'dl', false, :'dem1') \g /dev/null
reset role;
select t.ok((select status from public.call_consent_requests where id = :'dem2') = 'pending'
            and not exists (select 1 from public.audit_log where subject_child_id = :'lea' and action = 'calls.refused'),
            'E8 un refus renvoyé pour une ANCIENNE demande ne refuse pas la nouvelle');
select t.act(:'AL', true); set role authenticated;
select public.calls_consent_answer(:'dl', false, :'dem2', 0, app.legal_calls_version()) as e9 \gset
select public.calls_consent_answer(:'dl', false, :'dem2') \g /dev/null
reset role;
select t.ok((:'e9'::jsonb ->> 'decision') = 'refused' and (:'e9'::jsonb ->> 'sharing') = 'off' and (:'e9'::jsonb -> 'request') = 'null'::jsonb
            and (select status = 'refused' and answered_at is not null from public.call_consent_requests where id = :'dem2')
            and (select count(*) from public.consents where child_id = :'lea' and purpose = 'call_details' and not granted and source = 'rpc') = 1
            and (select count(*) from public.audit_log where subject_child_id = :'lea' and action = 'calls.refused') = 1,
            'E9 Léa refuse : demande fermée, un seul refus inscrit même s''il est renvoyé');
select t.act(:'P', false); set role authenticated;
select t.err(format('select public.calls_consent_request(%L)', :'lea'), 'calls_request_too_soon', 'E9 … 7 jours avant une nouvelle demande');
reset role;

-- De sa propre initiative, sans demande ; accord limité, retrait jamais.
select t.act(:'AL', true); set role authenticated;
select t.ok((public.calls_consent_answer(:'dl', true, null, :arrets, app.legal_calls_version()) ->> 'sharing') = 'on', 'E10 Léa active elle-même le partage, sans demande et sans attendre');
do $$
declare i int; v jsonb; n_ok int := 1; n_limite int := 0; d uuid := (select x.id from public.devices x where x.auth_user_id = auth.uid());
begin
  for i in 1..14 loop
    v := public.calls_consent_answer(d, false);
    if v ->> 'sharing' <> 'off' then raise exception 'ECHEC E11 : un retrait n''a pas été appliqué (tour %)', i; end if;
    v := public.calls_consent_answer(d, true, null, 9, app.legal_calls_version());
    if v ->> 'result' = 'ok' then n_ok := n_ok + 1; elsif v ->> 'result' = 'rate_limited' then n_limite := n_limite + 1; end if;
  end loop;
  perform t.ok(n_ok = 10 and n_limite = 5 and (v ->> 'sharing') = 'off', 'E11 dix accords par jour au plus ; les retraits passent toujours (' || n_ok || ' accords, ' || n_limite || ' limités)');
end $$;
reset role;
update public.consents set created_at = created_at - interval '2 days' where child_id = :'lea' and purpose = 'call_details';
select t.act(:'AL', true); set role authenticated;
select public.calls_consent_answer(:'dl', true, null, :arrets, app.legal_calls_version()) \g /dev/null
select public.calls_consent_answer(:'dl', false) as e12 \gset
reset role;
select t.ok((:'e12'::jsonb ->> 'sharing') = 'off', 'E11 … même après la limite, couper marche encore');

-- =============================================================================
-- F — Envoi
-- =============================================================================
select t.act(:'AL', true); set role authenticated;
select public.calls_consent_answer(:'dl', true, null, :arrets, app.legal_calls_version()) \g /dev/null
reset role;
-- L'accord est vieux de 3 heures (le banc ne peut pas attendre).
update public.call_sharing set since = now() - interval '3 hours' where device_id = :'dl';

select t.act(:'AL', true); set role authenticated;
select public.calls_report(:'dl', jsonb_build_array(
         t.appel('0639983801',         'incoming', now() - interval '100 minutes', 65000),
         t.appel('+33 6 39 98 38 01',  'outgoing', now() - interval '90 minutes',  1000),
         t.appel('0033639983801',      'missed',   now() - interval '80 minutes',  0),
         t.appel('0639983802',         'rejected', now() - interval '70 minutes',  null),
         t.appel(null,                 'blocked',  now() - interval '60 minutes',  0),
         t.appel('-2',                 'incoming', now() - interval '50 minutes',  5000))) as f1 \gset
reset role;
select t.ok(:'f1'::jsonb = '{"status": "ok"}'::jsonb and (select count(*) from public.comm_events where child_id = :'lea') = 6,
            'F1 accord en cours : les six appels sont reçus ; la réponse ne donne aucun compte');
select t.ok((select count(distinct counterparty_hash) = 1 and count(*) = 3 and bool_and(counterparty_hash = app.call_counterparty_code(:'fam', '+33639983801'))
               from public.comm_events where child_id = :'lea' and direction in ('incoming', 'outgoing', 'missed') and counterparty_hash is not null),
            'F2 trois écritures d''un même numéro (0, +33, 0033) : le même code');
select t.ok((select array_agg(direction::text || ':' || coalesce(duration_ms::text, 'inconnue') || ':' || (counterparty_hash is null)::text order by occurred_at)
               from public.comm_events where child_id = :'lea')
            = array['incoming:65000:false', 'outgoing:1000:false', 'missed:0:false', 'rejected:inconnue:false', 'blocked:0:true', 'incoming:5000:true'],
            'F3 type, durée et numéro masqué fidèles ; un numéro masqué n''a pas de code');
select t.ok((select array_agg(counterparty_last4 order by occurred_at) from public.comm_events where child_id = :'lea')
            is not distinct from array['3801', '3801', '3801', '3802', null, null],
            'F3 … les 4 derniers chiffres sont ceux du numéro, quelle que soit son écriture ; aucun pour un numéro masqué');
select t.act(:'AL', true); set role authenticated;
select public.calls_report(:'dl', (select jsonb_agg(x) from (
         select t.appel('0639983801', 'incoming', occurred_at, 65000) from public.comm_events where child_id = :'lea' and duration_ms = 65000
         union all select t.appel(null, 'blocked', occurred_at, 0) from public.comm_events where child_id = :'lea' and direction = 'blocked') v(x))) \g /dev/null
reset role;
select t.ok((select count(*) from public.comm_events where child_id = :'lea') = 6,
            'F4 les mêmes appels renvoyés (réponse perdue) : aucun n''est compté deux fois, avec ou sans numéro');
delete from public.comm_events where child_id = :'lea';

-- Numéro court, en 08, adresse : un code pour les regrouper, aucun chiffre. Même fin, deux personnes : deux codes.
select t.act(:'AL', true); set role authenticated;
select public.calls_report(:'dl', jsonb_build_array(
         t.appel('888', 'outgoing', now() - interval '9 minutes'), t.appel('0 800 000 000', 'outgoing', now() - interval '8 minutes'),
         t.appel('sip:lea.durand@exemple.fr', 'incoming', now() - interval '7 minutes'),
         t.appel('0639983801', 'incoming', now() - interval '6 minutes'), t.appel('+442079463801', 'incoming', now() - interval '5 minutes'))) \g /dev/null
reset role;
select t.ok((select array_agg(coalesce(counterparty_last4, 'aucun') order by occurred_at) = array['aucun', 'aucun', 'aucun', '3801', '3801']
                    and count(distinct counterparty_hash) = 5 from public.comm_events where child_id = :'lea'),
            'F4 … numéro court, en 08, adresse Internet : aucun chiffre ; deux numéros qui finissent pareil gardent deux codes');
delete from public.comm_events where child_id = :'lea';

-- Avant l'accord, dans le futur, illisible : la ligne est écartée, les autres passent.
select t.act(:'AL', true); set role authenticated;
select t.ok((public.calls_report(:'dl', jsonb_build_array(
         t.appel('0639983803', 'incoming', now() - interval '4 hours'),
         t.appel('0639983803', 'incoming', now() + interval '2 hours'),
         t.appel('0639983804', 'incoming', now() + interval '5 minutes'),
         t.appel('0639983805', 'inconnu',  now() - interval '5 minutes'),
         jsonb_build_object('number', '0639983805', 'direction', 'incoming', 'occurred_at', '0639983805'),
         jsonb_build_object('number', '0639983805', 'direction', 'incoming', 'occurred_at', '2026-13-45T99:99:99Z'),
         jsonb_build_object('number', '0639983805', 'direction', 'incoming'),
         jsonb_build_object('number', repeat('6', 300), 'direction', 'incoming', 'occurred_at', '2026-12-25T10:00:00Z'),
         '"0639983805"'::jsonb, 'null'::jsonb, '12'::jsonb, '[1]'::jsonb,
         t.appel('0639983806', 'outgoing', now() - interval '4 minutes') || '{"duration_ms": "0639983806"}'::jsonb,
         t.appel('0639983807', 'outgoing', now() - interval '3 minutes') || '{"duration_ms": -5}'::jsonb)) ->> 'status') = 'ok',
            'F5 un lot avec des lignes impossibles : pas d''erreur');
reset role;
select t.ok((select array_agg(counterparty_hash order by occurred_at) from public.comm_events where child_id = :'lea')
            = array[app.call_counterparty_code(:'fam', '+33639983806'), app.call_counterparty_code(:'fam', '+33639983807'), app.call_counterparty_code(:'fam', '+33639983804')]
            and (select count(*) from public.comm_events where child_id = :'lea' and duration_ms = 639983806) = 1
            and (select count(*) from public.comm_events where child_id = :'lea' and duration_ms is null) = 1,
            'F5 … écartés : avant l''accord, plus de 10 minutes dans le futur, type ou date illisible ; durée impossible = inconnue');
delete from public.comm_events where child_id = :'lea';

-- Urgence et aide.
select t.act(:'AL', true); set role authenticated;
select t.ok((public.calls_report(:'dl', (select jsonb_agg(t.appel(e.ecriture, d.d, now() - make_interval(secs => 60 + e.n)))
              from (select ecriture, row_number() over () as n from ecritures where protege) e cross join (values ('outgoing'), ('incoming'), ('missed')) d(d)))) = '{"status": "ok"}'::jsonb,
            'F6 appels d''urgence et d''aide (toutes les écritures, passés, reçus, manqués) : réponse ordinaire, sans erreur ni compte');
reset role;
select t.ok(not exists (select 1 from public.comm_events where child_id = :'lea'), 'F6 … aucun n''est enregistré, même sans numéro');
select t.act(:'AL', true); set role authenticated;
select public.calls_report(:'dl', jsonb_build_array(t.appel('3114', 'outgoing', now() - interval '9 minutes'), t.appel('0639983801', 'outgoing', now() - interval '8 minutes'))) \g /dev/null
reset role;
select t.ok((select count(*) from public.comm_events where child_id = :'lea') = 1, 'F6 … au milieu d''un lot, seul l''appel ordinaire est gardé');

-- Bornes du lot et du jour.
select t.act(:'AL', true); set role authenticated;
select t.err(format('select public.calls_report(%L, %L)', :'dl', '{"number":"0639983801"}'), 'invalid_calls', 'F7 un envoi qui n''est pas une liste : refusé');
select t.err(format('select public.calls_report(%L, null)', :'dl'), 'invalid_calls', 'F7 … absent : refusé');
select t.err(format('select public.calls_report(%L, (select jsonb_agg(1) from generate_series(1, 201)))', :'dl'), 'invalid_calls', 'F7 … plus de 200 appels : refusé');
select t.ok((public.calls_report(:'dl', '[]') ->> 'status') = 'ok', 'F7 … une liste vide : rien à faire');
reset role;
insert into public.comm_events (family_id, child_id, device_id, direction, occurred_at)
select :'fam', :'lea', :'dl', 'missed', now() - make_interval(secs => g) from generate_series(1, 998) g;
select t.act(:'AL', true); set role authenticated;
select t.ok((public.calls_report(:'dl', jsonb_build_array(t.appel('0639983801', 'incoming', now() - interval '2 seconds'))) ->> 'status') = 'ok'
            and (public.calls_report(:'dl', jsonb_build_array(t.appel('0639983801', 'incoming', now() - interval '1 second'))) ->> 'status') = 'rate_limited',
            'F8 mille appels par téléphone et par jour, pas plus');
reset role;
select t.ok((select count(*) from public.comm_events where child_id = :'lea') = 1000, 'F8 … le dernier envoi n''a rien enregistré');
delete from public.comm_events where child_id = :'lea';

-- Entre un retrait et un nouvel accord : jamais.
select t.act(:'AL', true); set role authenticated;
select public.calls_consent_answer(:'dl', false) \g /dev/null
select pg_sleep(0.2) \g /dev/null
select now() as entre_deux \gset
select pg_sleep(0.2) \g /dev/null
select public.calls_consent_answer(:'dl', true, null, :arrets, app.legal_calls_version()) \g /dev/null
select public.calls_report(:'dl', jsonb_build_array(t.appel('0639983801', 'incoming', :'entre_deux'::timestamptz), t.appel('0639983802', 'incoming', now() + interval '1 second'))) \g /dev/null
reset role;
select t.ok((select count(*) = 1 and bool_and(counterparty_hash = app.call_counterparty_code(:'fam', '+33639983802')) from public.comm_events where child_id = :'lea'),
            'F9 un appel passé entre le retrait et le nouvel accord n''est jamais reçu');

-- =============================================================================
-- G — Le numéro entier n'est nulle part, ses 4 derniers chiffres dans une seule colonne
-- =============================================================================
\set MOTIF '6[ ._-]?39[ ._-]?98[ ._-]?38[ ._-]?0[0-9]'
select t.ok(t.traces(:'MOTIF') = '', 'G1 le numéro n''est dans AUCUNE table (public, app, net, auth) ' || t.traces(:'MOTIF'));
select t.ok(t.colonnes('3802') = 'public.comm_events.counterparty_last4 ',
            'G1 … ses 4 derniers chiffres sont dans une seule colonne, prévue pour eux : ' || t.colonnes('3802'));
create table public.essai_38 (note text);
insert into public.essai_38 values ('06 39 98 38 01'), ('3802');
select t.ok(t.traces(:'MOTIF') = 'public.essai_38=1 ' and t.colonnes('3802') ~ 'public\.essai_38\.note', 'G1 … et ces recherches savent les trouver ailleurs quand ils y sont');
drop table public.essai_38;
select t.act(:'AL', true); set role authenticated;
select t.ok(t.refus_envoi(:'dl', '{"number":"0639983801"}') like 'invalid_calls%' and t.refus_envoi(:'dl', '{"number":"0639983801"}') !~ :'MOTIF'
            and t.refus_envoi(:'dh', '[{"number":"0639983801"}]') like 'device_required%' and t.refus_envoi(:'dh', '[{"number":"0639983801"}]') !~ :'MOTIF',
            'G2 le numéro n''apparaît dans aucun message d''erreur');
select t.ok(public.calls_report(:'dl', jsonb_build_array(t.appel('0639983801', 'incoming', now())))::text !~ :'MOTIF', 'G2 … ni dans la réponse');
reset role;
select t.act(:'P', false); set role authenticated;
select t.ok(public.export_child_data(:'lea')::text !~ :'MOTIF', 'G3 … ni dans l''export des données');
select t.ok(public.export_child_data(:'lea') -> 'comm_events' @> '[{"counterparty_last4": "3802"}]', 'G3 … qui contient, comme la page Appels, les 4 derniers chiffres');
reset role;
select t.ok((select count(*) from pg_trigger g join pg_proc f on f.oid = g.tgfoid
              where g.tgrelid = 'public.comm_events'::regclass and not g.tgisinternal and f.prosrc ~ 'call_counterparty_code') = 0,
            'G4 le code est calculé avant l''insertion, jamais par un déclencheur (la « pierre tombale » d''un appel effacé en dépend)');
-- Rejouer la migration ne change pas le secret : les appels d'hier et de demain se regroupent.
\ir ../migrations/0096_l38_appels_numeros.sql
select t.ok(app.call_counterparty_code(:'fam', '+33639980001') = :'code1', 'G5 migration rejouée : le secret, donc les codes, ne changent pas');

-- =============================================================================
-- H — Arrêt par le parent, nouvel appairage
-- =============================================================================
select count(*) as deja from public.comm_events where child_id = :'lea' \gset
select t.act(:'P', false); set role authenticated;
select public.calls_consent_stop(:'lea') as h1 \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select t.ok((public.calls_report(:'dl', jsonb_build_array(t.appel('0639983801', 'incoming', now()))) ->> 'status') = 'not_shared', 'H1 le parent arrête : plus rien n''est reçu, tout de suite');
select public.calls_consent_sync(:'dl', true) as h2 \gset
select t.ok((:'h2'::jsonb ->> 'sharing') = 'off' and (:'h2'::jsonb ->> 'decision') = 'stopped' and (:'h2'::jsonb ->> 'stops')::int = :arrets + 1,
            'H1 … le téléphone l''apprend à la lecture suivante');
reset role;
select t.ok((:'h1'::jsonb #>> '{phones,0,decision}') = 'stopped' and (:'h1'::jsonb -> 'next_request_at') = 'null'::jsonb
            and (select count(*) from public.consents where child_id = :'lea' and purpose = 'call_details' and basis = 'parental_authority' and not granted and granted_by = :'P') = 1
            and (select count(*) from public.audit_log where subject_child_id = :'lea' and action = 'calls.stopped') = 1
            and (select count(*) from public.comm_events where child_id = :'lea') = :deja,
            'H2 arrêt inscrit au nom du parent, sans délai avant une demande ; l''historique déjà partagé reste');
select t.act(:'AL', true); set role authenticated;
select t.ok((public.calls_consent_answer(:'dl', true, null, :arrets, app.legal_calls_version()) ->> 'result') = 'stopped_meanwhile'
            and (public.calls_consent_sync(:'dl', true) ->> 'sharing') = 'off',
            'H3 un accord donné hors réseau AVANT que le téléphone apprenne l''arrêt ne l''annule pas');
select t.ok((public.calls_consent_answer(:'dl', true, null, :arrets + 1, app.legal_calls_version()) ->> 'sharing') = 'on',
            'H4 une fois l''arrêt connu, Léa peut réactiver');
reset role;

-- Nouvel appairage : coupé. Une demande en attente l'attend encore.
select t.act(:'P', false); set role authenticated;
select (public.pairing_start(:'fam', :'lea'))->>'code' as code_n \gset
update public.devices set revoked_at = now() where id = :'dl';
select t.ok((public.calls_consent_view(:'lea') -> 'phones') = '[]'::jsonb, 'H5 téléphone retiré : plus aucun partage affiché');
reset role;
select t.act(:'AL', true); set role authenticated;
select t.err(format('select public.calls_report(%L, ''[]'')', :'dl'), 'device_required', 'H5 … il ne peut plus rien envoyer');
select t.err(format('select public.calls_consent_answer(%L, true)', :'dl'), 'device_required', 'H5 … ni répondre');
reset role;
select t.act(:'AN', true); set role authenticated;
select public.pairing_complete(:'code_n', '{"platform":"android","model":"SM-E2E01"}'::jsonb) ->> 'device_id' as dn \gset
select t.ok((public.calls_consent_sync(:'dn', true) ->> 'sharing') = 'off', 'H6 nouvel appairage : coupé, l''accord ne suit pas');
select t.err(format('select public.calls_report(%L, ''[]'')', :'dl'), 'device_required', 'H6 … un envoi préparé avant ce nouvel appairage est refusé');
select t.ok((public.calls_report(:'dn', jsonb_build_array(t.appel('0639983801', 'incoming', now()))) ->> 'status') = 'not_shared', 'H6 … rien n''est reçu sans nouvel accord');
select t.ok((public.calls_consent_answer(:'dn', true, null, 0, app.legal_calls_version()) ->> 'sharing') = 'on', 'H6 … Léa peut accepter sur ce téléphone');
select public.calls_consent_answer(:'dn', false) \g /dev/null
reset role;

-- =============================================================================
-- I — Âge
-- =============================================================================
select t.act(:'AH', true); set role authenticated;
select public.calls_consent_answer(:'dh', true, null, 0, app.legal_calls_version()) as i1 \gset
reset role;
select t.ok((:'i1'::jsonb ->> 'sharing') = 'on' and (:'i1'::jsonb ->> 'basis') = 'child_consent' and not app.has_calls_attestation(:'hugo')
            and exists (select 1 from public.consents where child_id = :'hugo' and purpose = 'call_details' and granted and basis = 'child_consent'),
            'I1 à 16 ans : son consentement suffit, sans attestation d''un parent');
-- La date de naissance est corrigée : Hugo a en fait 13 ans.
update public.children set birth_date = current_date - interval '13 years' where id = :'hugo';
select t.act(:'AH', true); set role authenticated;
select t.ok((public.calls_consent_sync(:'dh', true) ->> 'sharing') = 'age'
            and (public.calls_report(:'dh', jsonb_build_array(t.appel('0639983801', 'incoming', now()))) ->> 'status') = 'not_shared',
            'I2 date de naissance corrigée (13 ans) : l''accord ne vaut plus, plus rien n''est reçu');
select t.ok((public.calls_consent_answer(:'dh', true, null, 0, app.legal_calls_version()) ->> 'result') = 'terms_required', 'I2 … l''attestation d''un parent est maintenant exigée');
reset role;
select t.act(:'P', false); set role authenticated;
select public.child_attest(:'hugo', jsonb_build_object('parental_authority', true, 'child_informed', true, 'version', app.legal_calls_version())) \g /dev/null
reset role;
select t.act(:'AH', true); set role authenticated;
select t.ok((public.calls_consent_answer(:'dh', true, null, 0, app.legal_calls_version()) ->> 'sharing') = 'on', 'I2 … puis un nouvel accord est possible');
reset role;
-- Anniversaire : 15 ans.
update public.children set birth_date = current_date - interval '15 years' where id = :'hugo';
select t.act(:'AH', true); set role authenticated;
select t.ok((public.calls_consent_sync(:'dh', true) ->> 'sharing') = 'age'
            and (public.calls_report(:'dh', jsonb_build_array(t.appel('0639983801', 'incoming', now()))) ->> 'status') = 'not_shared',
            'I3 le jour de ses 15 ans : l''accord donné avant ne vaut plus, le jeune choisit de nouveau');
select t.ok((public.calls_consent_answer(:'dh', true, null, 0, app.legal_calls_version()) ->> 'basis') = 'child_consent'
            and (public.calls_consent_sync(:'dh', true) ->> 'sharing') = 'on', 'I3 … cette fois par son propre consentement');
reset role;
-- Textes des appels montés plus tard : l'accord donné sur les anciens est à redemander.
update public.call_sharing set text_version = '2026-12-20' where device_id = :'dh';
select t.act(:'AH', true); set role authenticated;
select t.ok((public.calls_consent_sync(:'dh', true) ->> 'sharing') = 'terms'
            and (public.calls_report(:'dh', jsonb_build_array(t.appel('0639983801', 'incoming', now()))) ->> 'status') = 'not_shared',
            'I4 accord donné sur des textes devenus trop anciens : en pause, plus rien n''est reçu');
select t.ok((public.calls_consent_answer(:'dh', false) ->> 'sharing') = 'off', 'I4 … et il peut toujours être retiré');
reset role;
select t.ok(not exists (select 1 from public.comm_events where child_id = :'hugo'), 'I5 aucun appel d''Hugo n''a été reçu pendant ces pauses');

-- =============================================================================
-- J — Ancienne application : rien ne change pour elle
-- =============================================================================
select t.act(:'AH', true); set role authenticated;
do $$
begin
  for i in 1..10 loop perform public.child_record_assent(true, '2026-12-12', repeat('cd', 32)); end loop;
end $$;
select t.err('select public.child_record_assent(true)', 'too_many_requests', 'J1 la limite des réponses sur la supervision reste de dix par jour');
insert into public.device_status (family_id, child_id, device_id, battery_level, captured_at) values (:'fam', :'hugo', :'dh', 80, now());
reset role;
select t.ok((select count(*) from public.consents where child_id = :'hugo' and purpose = 'supervision' and device_id = :'dh') = 10,
            'J1 … et les décisions sur les appels ne l''ont pas entamée');
select t.ok(exists (select 1 from public.device_status where device_id = :'dh'), 'J2 le relevé d''état d''une ancienne application passe toujours');

-- =============================================================================
-- K — Journal, export, conservation
-- =============================================================================
select t.act(:'AN', true); set role authenticated;
select t.ok((select array_agg(distinct e ->> 'action' order by e ->> 'action') from jsonb_array_elements(public.child_audit_log(200)) e where e ->> 'action' like 'calls.%')
            = array['calls.accepted', 'calls.cancelled', 'calls.refused', 'calls.requested', 'calls.stopped', 'calls.withdrawn'],
            'K1 l''enfant lit dans son journal toutes les demandes, réponses et arrêts');
reset role;
select t.act(:'P', false); set role authenticated;
select public.export_child_data(:'lea') as k2 \gset
reset role;
select t.ok(jsonb_array_length(:'k2'::jsonb -> 'call_consent_requests') = 5 and jsonb_array_length(:'k2'::jsonb -> 'call_sharing') = 2
            and (:'k2'::jsonb -> 'comm_events') is not null, 'K2 export : demandes, accord par téléphone, appels');
-- Effacer les appels efface aussi les 4 derniers chiffres : la trace d'effacement (0086) ne garde que le code.
select t.act(:'P', false); set role authenticated;
select public.history_erase('calls', :'lea', p_ids => (select array_agg(id) from public.comm_events where child_id = :'lea')) \g /dev/null
reset role;
select t.ok(not exists (select 1 from public.comm_events where child_id = :'lea') and t.colonnes('3802') = ''
            and exists (select 1 from app.erased_keys k where to_jsonb(k)::text like '%' || app.call_counterparty_code(:'fam', '+33639983802') || '%')
            and not exists (select 1 from app.erased_keys k where to_jsonb(k)::text ~ '\|3802\|'),
            'K2 effacement par le parent : plus aucun appel, plus aucun des 4 derniers chiffres');

select t.act(:'PX', false); set role authenticated;
select (public.pairing_start(:'famx', :'zoe'))->>'code' as code_z \gset
reset role;
select t.act(:'AZ', true); set role authenticated;
select public.pairing_complete(:'code_z', '{"platform":"android","model":"SM-E2E01"}'::jsonb) ->> 'device_id' as dz \gset
select public.calls_consent_sync(:'dz', false) \g /dev/null
reset role;
select t.act(:'PX', false); set role authenticated;
select public.calls_consent_request(:'zoe') \g /dev/null
reset role;
update public.call_consent_requests set requested_at = now() - interval '400 days' where child_id = :'zoe';
update public.call_consent_requests set answered_at = now() - interval '400 days' where id = :'dem1';
update public.devices set revoked_at = now() - interval '400 days' where id = :'dl';
select app.run_data_retention() as k3 \gset
select t.ok((:'k3'::jsonb ->> 'call_consent_requests_closed') = '1' and (:'k3'::jsonb ->> 'call_sharing_revoked') = '1'
            and not exists (select 1 from public.call_consent_requests where id = :'dem1')
            and not exists (select 1 from public.call_sharing where device_id = :'dl')
            and exists (select 1 from public.call_sharing where device_id = :'dn')
            and exists (select 1 from public.call_consent_requests where child_id = :'zoe' and status = 'pending'),
            'K3 conservation : demandes closes et téléphones retirés partent après un an ; une demande en attente et un téléphone actif restent');

-- --- Fin : textes d'origine, puis nettoyage ---------------------------------------------
:def_textes ;
discard plans;
select t.ok(app.legal_version() = :'textes', 'L38 version des textes remise comme avant (' || app.legal_version() || ')');
drop function t.appel(text, text, timestamptz, bigint);
drop function t.traces(text);
drop function t.colonnes(text);
drop function t.refus_envoi(uuid, jsonb);
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.consents,public.comm_events,public.call_consent_requests,public.call_sharing,public.device_status,public.device_report_state}'
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id in (:'fam', :'famx');
delete from auth.users where id in (:'P', :'P2', :'PX', :'AL', :'AH', :'AZ', :'AN');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'P', :'P2', :'PX', :'AL', :'AH', :'AZ', :'AN', :'fam', :'famx', :'lea', :'hugo', :'zoe', :'dl', :'dh', :'dn', :'dz']::uuid[]) \gset
select t.ok(:'restes' = '',
            'L38 nettoyage : plus aucune ligne des tables écrites par le fichier ne référence ses familles, enfants, appareils et comptes'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
