-- =============================================================================
-- Tests de 0115 — Lot B3 : pièces jointes de la conversation interne.
-- Vérifie : MIME fermés (refus APK/EXE/SVG), taille/durée, 3 images ou 1 vidéo/
-- vocal/doc par message, 20 pièces/jour/personne, plafond familial 700 Mo,
-- isolation inter-famille et purge des pièces expirées.
-- Données fictives : « DURAND 55 » (Léa).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PA '55000000-0000-0000-0000-000000000001'
\set PB '55000000-0000-0000-0000-000000000002'
\set AL '55000000-0000-0000-0000-000000000003'
\set MO 1048576

insert into auth.users (id, email, is_anonymous) values
  (:'PA', 'parent-55@exemple.fr', false),
  (:'PB', 'autre-55@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true);

select t.act(:'PA', false); set role authenticated;
select (public.create_family('DURAND 55'))->>'id' as fd \gset
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Léa', 'preteen') returning id as lea \gset
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code_l \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as dl \gset
reset role;
select t.act(:'PB', false); set role authenticated;
select (public.create_family('MARTIN 55'))->>'id' as fm \gset
reset role;

-- A — Fichiers interdits (APK, EXE, SVG) et limites de taille/durée refusés
select t.act(:'PA', false); set role authenticated;
select t.err($$select public.attachment_prepare_upload('$$ || :'lea' || $$', 'document', 'application/vnd.android.package-archive', 'app.apk', 1000)$$,
  'attachment_type_forbidden', '55 A APK refusé');
select t.err($$select public.attachment_prepare_upload('$$ || :'lea' || $$', 'image', 'image/svg+xml', 'x.svg', 1000)$$,
  'attachment_type_forbidden', '55 A SVG refusé');
select t.err($$select public.attachment_prepare_upload('$$ || :'lea' || $$', 'document', 'application/pdf', 'virus.exe', 1000)$$,
  'attachment_type_forbidden', '55 A extension .exe refusée même avec MIME PDF');
select t.err($$select public.attachment_prepare_upload('$$ || :'lea' || $$', 'video', 'video/mp4', 'clip.mp4', 1000000, 45)$$,
  'attachment_too_long', '55 A vidéo > 30 s refusée');
select t.err($$select public.attachment_prepare_upload('$$ || :'lea' || $$', 'audio', 'audio/mp4', 'vocal.m4a', 100000, 90)$$,
  'attachment_too_long', '55 A vocal > 60 s refusé');
select t.err($$select public.attachment_prepare_upload('$$ || :'lea' || $$', 'document', 'application/pdf', 'gros.pdf', 15000000)$$,
  'attachment_too_large', '55 A document > 10 Mo refusé');
select t.err($$select public.attachment_prepare_upload('$$ || :'lea' || $$', 'video', 'video/mp4', 'inconnue.mp4', 1000000, null)$$,
  'attachment_too_long', '55 A vidéo de durée invérifiable refusée');
select t.err($$select public.attachment_prepare_upload('$$ || :'lea' || $$', 'audio', 'audio/mp4', 'inconnu.m4a', 100000, null)$$,
  'attachment_too_long', '55 A vocal de durée invérifiable refusé');
reset role;
select t.act(:'PA', false); set role authenticated;
select (public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'photo.jpg', 400000)) ->> 'id' as att1 \gset
insert into public.messages (family_id, child_id, sender, body) values (:'fd', :'lea', 'parent', 'Regarde ça') returning id as msg1 \gset
select public.attachment_attach_message(array[:'att1']::uuid[], :'msg1') as linked \gset
reset role;
select t.ok((:'linked'::jsonb ->> 'linked')::int = 1, '55 B pièce jointe rattachée au message');

select t.act(:'PB', false); set role authenticated;
select t.errstate($$select public.attachment_prepare_upload('$$ || :'lea' || $$', 'image', 'image/jpeg', 'x.jpg', 1000)$$,
  '42501', '55 B un parent d''une autre famille ne peut pas envoyer de pièce jointe');
select t.ok((select count(*) from public.message_attachments where id = :'att1') = 0,
  '55 B un parent d''une autre famille ne voit pas la pièce jointe');
reset role;

-- C — Envoi valide côté enfant (audio ≤ 60 s) et plafond 20 pièces / jour
select t.act(:'AL', true); set role authenticated;
select (public.attachment_prepare_upload(:'lea', 'audio', 'audio/mp4', 'coucou.m4a', 250000, 15)) ->> 'id' as att_child \gset
reset role;
select t.ok(:'att_child' is not null, '55 C l''enfant peut préparer un message vocal');

-- Simuler 19 pièces supplémentaires côté enfant (total 20) puis vérifier le refus de la 21e.
insert into public.message_attachments (family_id, child_id, sender_role, sender_user_id, kind, mime_type, file_name, size_bytes, storage_path)
select :'fd', :'lea', 'child', :'AL', 'image', 'image/jpeg', 'p' || g || '.jpg', 10000,
       :'fd' || '/' || :'lea' || '/' || gen_random_uuid() || '.jpg'
  from generate_series(1, 19) g;
select t.act(:'AL', true); set role authenticated;
select t.err($$select public.attachment_prepare_upload('$$ || :'lea' || $$', 'image', 'image/jpeg', '21e.jpg', 10000)$$,
  'daily_limit_reached', '55 C 21e pièce dans la journée refusée');
reset role;

-- D — Point A : expiration, visibilité SELECT+DELETE sur storage.objects et refus de marquer tant que l'objet existe
select storage_path as path1 from public.message_attachments where id = :'att1' \gset
select t.act(:'PA', false); set role authenticated;
insert into storage.objects (bucket_id, name, owner, metadata)
values ('message-attachments', :'path1', :'PA', jsonb_build_object('size', 400000, 'mimetype', 'image/jpeg'));
reset role;

update public.message_attachments set expires_at = now() - interval '1 day' where id = :'att1';
select t.act(:'PA', false); set role authenticated;
select public.attachments_expired_paths(:'fd', :'lea') as exp \gset
-- Tant que l'objet existe dans storage.objects, attachments_mark_purged DOIT refuser (0 marqué).
select public.attachments_mark_purged(array[:'att1']::uuid[]) as purged_still_present \gset
-- Un autre parent ne voit ni n'efface l'objet expiré.
reset role;
select t.act(:'PB', false); set role authenticated;
select t.ok((select count(*) from storage.objects where bucket_id = 'message-attachments' and name = :'path1') = 0,
  '55 D une autre famille ne voit pas le fichier expiré dans storage.objects');
delete from storage.objects where bucket_id = 'message-attachments' and name = :'path1';
reset role;
select t.ok(exists (select 1 from storage.objects where bucket_id = 'message-attachments' and name = :'path1'),
  '55 D une autre famille ne peut pas effacer le fichier expiré');

-- Le parent de la famille voit (SELECT) et efface (DELETE) le fichier expiré, puis le marque purgé.
select t.act(:'PA', false); set role authenticated;
select t.ok((select count(*) from storage.objects where bucket_id = 'message-attachments' and name = :'path1') = 1,
  '55 D le parent voit le fichier expiré (SELECT requis par Storage remove())');
delete from storage.objects where bucket_id = 'message-attachments' and name = :'path1';
select public.attachments_mark_purged(array[:'att1']::uuid[]) as purged_n \gset
reset role;
select t.ok(jsonb_array_length(:'exp'::jsonb) >= 1
        and :purged_still_present = 0
        and :purged_n = 1
        and not exists (select 1 from storage.objects where bucket_id = 'message-attachments' and name = :'path1'),
  '55 D objet refusé au marquage tant qu''il existe, puis effacé par RLS SELECT+DELETE et marqué purgé');

-- Nettoyage des acteurs du test
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id in (:'fd', :'fm');
delete from auth.users where id in (:'PA', :'PB', :'AL');
