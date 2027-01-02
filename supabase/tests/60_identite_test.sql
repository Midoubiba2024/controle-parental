-- AP-3. Le carré bleu est fictif. La base ne conserve aucune autre version.
\set ON_ERROR_STOP 1
begin;
\set P '60000000-0000-0000-0000-000000000001'
\set X '60000000-0000-0000-0000-000000000002'
\set L '60000000-0000-0000-0000-000000000003'
\set photo '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAFAAUADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAUH/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AjgDcUwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB/9k='
insert into auth.users(id,is_anonymous) values (:'P',false),(:'X',false),(:'L',true);
select t.act(:'P',false); set role authenticated;
select public.create_family('DURAND 60')->>'id' as f \gset
insert into public.children(family_id,display_name) values (:'f','Léa') returning id as lea \gset
insert into public.children(family_id,display_name) values (:'f','Hugo') returning id as hugo \gset
select t.ok(public.child_identity(:'lea')->>'color'<>public.child_identity(:'hugo')->>'color','60 couleurs distinctes');
-- Appareil avec les accords précédents, sans attestation du 2 janvier.
reset role;
update public.consents set version='2026-12-29' where child_id=:'lea';
select t.ok(app.legal_version()='2027-01-02' and app.has_parental_attestation(:'lea') and app.calls_terms_ok(:'lea')
  and app.has_current_attestation(:'lea') and app.has_telegram_attestation(:'lea'),'60 accords de décembre toujours valides');
set role authenticated;
select public.pairing_start(:'f',:'lea','standard')->>'code' as code \gset
select t.ok(public.child_identity(:'lea','OCEAN',null,:'photo')->>'jpeg_base64'=:'photo','60 parent dépose');
select t.ok(public.export_child_data(:'lea')->'identity' =
  jsonb_build_object('color','OCEAN','avatar','UNICORN','jpeg_base64',:'photo'),'60 export du parent complet');
reset role;
select t.act(:'X',false); set role authenticated;
select public.create_family('MARTIN 60');
select t.errstate(format('select app.export_identity(%L)',:'lea'),'42501','60 rubrique inaccessible à un tiers');
select t.err(format('select public.export_child_data(%L)',:'lea'),'introuvable|refusé','60 export étranger refusé');
select t.errstate(format('select public.child_identity(%L)',:'lea'),'42501','60 autre famille refusée');
select t.errstate(format('select public.child_identity(%L,p_remove=>true)',:'lea'),'42501','60 suppression interdite');
reset role;
select t.act(:'L',true); set role authenticated;
select public.pairing_complete(:'code','{"platform":"android","model":"Téléphone de Léa"}');
select public.child_record_assent(true,'2026-12-29');
select t.ok(app.current_child_id()=:'lea' and exists(select from public.consents where child_id=:'lea'
  and purpose='supervision' and granted and version='2026-12-29'),'60 supervision conservée avec la notice précédente');
select t.errstate(format('select public.child_identity(%L)',:'hugo'),'42501','60 autre enfant invisible');
select t.errstate(format('select public.child_identity(%L,p_jpeg_base64=>%L)',:'hugo',:'photo'),'42501','60 autre enfant en écriture');
select t.errstate('select * from app.child_identity','42501','60 octets privés');
select t.ok(public.child_identity(:'lea','FOREST','FOX')->>'jpeg_base64'=:'photo','60 choix du dessin conserve la photo');
select t.errstate(format('select public.child_identity(%L,p_jpeg_base64=>%L)',:'lea',
 encode(overlay(decode(:'photo','base64') placing decode('ffe1','hex') from 3 for 2),'base64')),
 '22023','60 EXIF refusé');
select t.ok(public.child_identity(:'lea',p_remove=>true)->>'jpeg_base64' is null,'60 retrait enfant');
reset role;
select t.ok((select jpeg is null and color='FOREST' and avatar='FOX' from app.child_identity where child_id=:'lea'),'60 retrait réel et dernier choix');
select t.act(:'P',false); set role authenticated;
select public.child_identity(:'lea',p_jpeg_base64=>:'photo');
select public.child_identity(:'lea',p_jpeg_base64=>encode(set_byte(decode(:'photo','base64'),14,2),'base64'));
reset role;
select t.ok(not exists(select from app.child_identity where jpeg=decode(:'photo','base64')),'60 remplacement sans copie');
set role authenticated;
select public.rgpd_delete_child(:'lea');
reset role;
select t.ok(not exists(select from app.child_identity where child_id=:'lea'),'60 effacement avec enfant');
rollback;
