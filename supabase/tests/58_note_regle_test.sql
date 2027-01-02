\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
begin;
\set P '58000000-0000-0000-0000-000000000001'
\set A '58000000-0000-0000-0000-000000000002'
\set X '58000000-0000-0000-0000-000000000003'
insert into auth.users (id, email, is_anonymous) values
  (:'P', 'parent-58@exemple.fr', false), (:'X', 'autre-58@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'A', true);
select t.act(:'X', false); set role authenticated;
select (public.create_family('DURAND 58 bis'))->>'id' as fx \gset
reset role;
select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 58'))->>'id' as f \gset
insert into public.children (family_id, display_name) values (:'f', 'Léa') returning id as c \gset
select (public.pairing_start(:'f', :'c', 'standard'))->>'code' as code \gset
insert into public.app_rules (family_id, child_id, target_type, target_value, action)
  values (:'f', :'c', 'package', 'fr.exemple.jeu', 'block') returning id as r \gset
select t.ok((select parent_note is null from public.app_rules where id = :'r'), '58 ancienne écriture sans note');
update public.app_rules set parent_note = repeat('é',160) where id = :'r';
select t.err(format('update public.app_rules set parent_note = repeat(%L,161) where id = %L','é',:'r'),
  'app_rules_parent_note_check','58 longueur limitée à 160 caractères');
select t.err(format('update public.app_rules set parent_note = %L where id = %L','   ',:'r'),
  'app_rules_parent_note_check','58 espaces seuls refusés');
reset role;
select t.act(:'A', true); set role authenticated;
select public.pairing_complete(:'code', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as d \gset
select t.ok((select char_length(parent_note) = 160 from public.app_rules where id = :'r'), '58 appareil de Léa en lecture');
with modif as (update public.app_rules set parent_note = null where id = :'r' returning id)
select t.ok(not exists(select 1 from modif), '58 appareil sans écriture');
insert into public.requests (family_id, child_id, device_id, kind, payload)
  values (:'f', :'c', :'d', 'unblock_app', '{"package_name":"fr.exemple.jeu","reason":"blocked"}') returning id as demande \gset
reset role;
select t.act(:'X', false); set role authenticated;
select t.ok(not exists(select 1 from public.app_rules where id = :'r'), '58 autre famille sans lecture');
with modif as (update public.app_rules set parent_note = null where id = :'r' returning id)
select t.ok(not exists(select 1 from modif), '58 autre famille sans écriture');
reset role;
select t.act(:'P', false); set role authenticated;
select public.request_answer(:'demande', true, p_today => true);
update public.app_rules set parent_note = 'Après le repas' where id = :'r';
select t.ok(exists(select 1 from public.time_grants where request_id = :'demande'), '58 note sans retrait de l’accord du jour');
select t.ok((select action = 'block' and parent_note = 'Après le repas' from public.app_rules where id = :'r'), '58 note seule modifiée');
select public.settings_export(:'c') as sauvegarde \gset
select t.ok(:'sauvegarde'::jsonb #>> '{apps,0,parent_note}' = 'Après le repas', '58 note dans le fichier de réglages');
select public.settings_restore(:'c', jsonb_set(:'sauvegarde'::jsonb, '{apps,0,parent_note}', 'null'));
select t.ok((select parent_note is null from public.app_rules where id = :'r'), '58 absence de note explicite restaurée');
select public.settings_restore(:'c', :'sauvegarde'::jsonb);
select t.ok((select parent_note = 'Après le repas' from public.app_rules where id = :'r'), '58 note restaurée');
select t.ok(exists(select 1 from public.time_grants where request_id = :'demande'), '58 restaurer la seule note préserve l’accord');
select public.settings_restore(:'c', :'sauvegarde'::jsonb #- '{apps,0,parent_note}');
select t.ok((select parent_note = 'Après le repas' from public.app_rules where id = :'r'), '58 ancienne sauvegarde sans clé, note conservée');
select t.err(format('select public.settings_restore(%L, %L::jsonb)', :'c',
  jsonb_set(:'sauvegarde'::jsonb, '{apps,0,parent_note}', to_jsonb(repeat('é',161)))),
  'settings_file_invalid', '58 note trop longue refusée à la restauration');
select t.err(format('select public.settings_restore(%L, %L::jsonb)', :'c',
  jsonb_set(:'sauvegarde'::jsonb, '{apps,0,parent_note}', 'false')),
  'settings_file_invalid', '58 note de type inattendu refusée');
select t.ok((select parent_note = 'Après le repas' from public.app_rules where id = :'r'), '58 note intacte après refus');
update public.app_rules set parent_note = null where id = :'r';
select t.ok((select parent_note is null from public.app_rules where id = :'r'), '58 note effaçable');
select public.settings_restore(:'c', jsonb_set(:'sauvegarde'::jsonb, '{apps}', '[]'));
select t.ok(not exists(select 1 from public.app_rules where child_id = :'c'), '58 règle absente du fichier retirée');
select public.settings_restore(:'c', :'sauvegarde'::jsonb);
select t.ok((select parent_note = 'Après le repas' from public.app_rules where child_id = :'c' and target_value = 'fr.exemple.jeu'),
  '58 retour en arrière recrée la règle avec sa note');

-- « Bravo ! » : choix du parent par enfant, allumé au départ.
insert into public.access_policies (family_id, child_id) values (:'f', :'c') on conflict (child_id) do nothing;
select t.ok((select finish_praise from public.access_policies where child_id = :'c'), '58 félicitation allumée au départ');
update public.access_policies set finish_praise = false where child_id = :'c';
reset role;
select t.act(:'A', true); set role authenticated;
select t.ok((select not finish_praise from public.access_policies where child_id = :'c'), '58 téléphone de Léa lit le choix');
with modif as (update public.access_policies set finish_praise = true where child_id = :'c' returning child_id)
select t.ok(not exists(select 1 from modif), '58 téléphone sans écriture du choix');
reset role;
select t.act(:'P', false); set role authenticated;
select public.settings_export(:'c') as eteinte \gset
select t.ok(:'eteinte'::jsonb #> '{rules,finish_praise}' = 'false', '58 choix dans le fichier de réglages');
update public.access_policies set finish_praise = true where child_id = :'c';
select public.settings_restore(:'c', :'eteinte'::jsonb);
select t.ok((select not finish_praise from public.access_policies where child_id = :'c'), '58 choix restauré');
select public.settings_restore(:'c', :'eteinte'::jsonb #- '{rules,finish_praise}');
select t.ok((select not finish_praise from public.access_policies where child_id = :'c'), '58 ancien fichier sans clé, choix conservé');
select public.settings_restore(:'c', jsonb_set(:'eteinte'::jsonb, '{rules,finish_praise}', 'true'));
select t.ok((select finish_praise from public.access_policies where child_id = :'c'), '58 choix rallumé par le fichier');
select t.err(format('select public.settings_restore(%L, %L::jsonb)', :'c',
  jsonb_set(:'eteinte'::jsonb, '{rules,finish_praise}', '"parfois"')),
  'settings_file_invalid', '58 choix de type inattendu refusé');
delete from public.access_policies where child_id = :'c';
select public.settings_restore(:'c', :'eteinte'::jsonb #- '{rules,finish_praise}');
select t.ok((select finish_praise from public.access_policies where child_id = :'c'), '58 ancien fichier sur enfant sans réglage : allumée');
reset role;
select t.ok(exists(select 1 from public.audit_log where target_id = :'r' and detail->'fields' ? 'parent_note')
  and not exists(select 1 from public.audit_log where target_id = :'r' and detail::text like '%Après le repas%'),
  '58 modification visible au journal sans son contenu');
rollback;
