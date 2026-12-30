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
reset role;
select storage_path as path1 from public.message_attachments where id = :'att1' \gset
select t.act(:'PA', false); set role authenticated;
insert into storage.objects (bucket_id, name, owner, metadata)
values ('message-attachments', :'path1', :'PA', jsonb_build_object('size', 400000, 'mimetype', 'image/jpeg'));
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

-- D2 — Cas limites de la garde serveur (coupure réseau / envoi abandonné / lot mixte)
-- 1) Ligne expirée sans objet dans storage.objects -> marquée ;
-- 2) Envoi préparé puis abandonné (> 2 h) sans objet -> marqué et place libérée ;
-- 3) Lot de deux lignes (une absente, une encore présente dans Storage) -> une seule marquée.
select t.act(:'PA', false); set role authenticated;
select (public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'sans-objet.jpg', 111000)) ->> 'id' as att_missing \gset
select (public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'abandonne.jpg', 222000)) ->> 'id' as att_orphan \gset
select (public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'encore-la.jpg', 333000)) ->> 'id' as att_present \gset
reset role;
select storage_path as path_present from public.message_attachments where id = :'att_present' \gset
select t.act(:'PA', false); set role authenticated;
insert into storage.objects (bucket_id, name, owner, metadata)
values ('message-attachments', :'path_present', :'PA', jsonb_build_object('size', 333000, 'mimetype', 'image/jpeg'));
reset role;
update public.message_attachments set expires_at = now() - interval '1 hour' where id in (:'att_missing', :'att_present');
update public.message_attachments set created_at = now() - interval '3 hours' where id = :'att_orphan';

select t.act(:'PA', false); set role authenticated;
-- Envoi abandonné (> 2 h) sans objet : marqué purgé et retiré du cumul familial.
select public.attachments_mark_purged(array[:'att_orphan']::uuid[]) as purged_orphan \gset
-- Lot mixte (att_missing sans objet + att_present encore dans Storage) : 1 seule marquée.
select public.attachments_mark_purged(array[:'att_missing', :'att_present']::uuid[]) as purged_mixed \gset
reset role;
select t.ok(:purged_orphan = 1
        and (select purged_at is not null from public.message_attachments where id = :'att_orphan'),
  '55 D2 envoi préparé puis abandonné (> 2 h) sans objet : marqué purgé (place rendue)');
select t.ok(:purged_mixed = 1
        and (select purged_at is not null from public.message_attachments where id = :'att_missing')
        and (select purged_at is null from public.message_attachments where id = :'att_present'),
  '55 D2 lot mixte : seule la ligne sans objet dans Storage est marquée purgée');
delete from storage.objects where bucket_id = 'message-attachments' and name = :'path_present';
select t.act(:'PA', false); set role authenticated;
select public.attachments_mark_purged(array[:'att_present']::uuid[]) \g /dev/null
reset role;

-- E — Point B : effacer un message met le fichier en file d'effacement ; préparer l'effacement enfant/famille
select t.act(:'PA', false); set role authenticated;
select (public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'photo2.jpg', 300000)) ->> 'id' as att2 \gset
reset role;
select storage_path as path2 from public.message_attachments where id = :'att2' \gset
select t.act(:'PA', false); set role authenticated;
insert into storage.objects (bucket_id, name, owner, metadata)
values ('message-attachments', :'path2', :'PA', jsonb_build_object('size', 300000, 'mimetype', 'image/jpeg'));
insert into public.messages (family_id, child_id, sender, body) values (:'fd', :'lea', 'parent', 'Message à effacer') returning id as msg2 \gset
select public.attachment_attach_message(array[:'att2']::uuid[], :'msg2') \g /dev/null
reset role;

-- Suppression du message (cascade sur message_attachments) : le chemin part dans la file de purge.
delete from public.messages where id = :'msg2';
select t.ok(not exists (select 1 from public.message_attachments where id = :'att2')
        and exists (select 1 from app.attachment_purge_queue where storage_path = :'path2'),
  '55 E suppression d''un message : le chemin est conservé dans la file d''effacement');

select t.act(:'PA', false); set role authenticated;
select public.attachments_expired_paths(:'fd', :'lea') as exp2 \gset
select t.ok(exists (select 1 from jsonb_array_elements(:'exp2'::jsonb) e where e ->> 'storage_path' = :'path2'),
  '55 E attachments_expired_paths expose la pièce mise en file après effacement du message');
select t.ok((select count(*) from storage.objects where bucket_id = 'message-attachments' and name = :'path2') = 1,
  '55 E le parent voit (SELECT) le fichier en file dans storage.objects');
delete from storage.objects where bucket_id = 'message-attachments' and name = :'path2';
select public.attachments_mark_purged(array[(
  select (e ->> 'id')::uuid from jsonb_array_elements(:'exp2'::jsonb) e where e ->> 'storage_path' = :'path2' limit 1
)]) as purged_q \gset
reset role;
select t.ok(:purged_q = 1
        and not exists (select 1 from app.attachment_purge_queue where storage_path = :'path2')
        and not exists (select 1 from storage.objects where bucket_id = 'message-attachments' and name = :'path2'),
  '55 E fichier supprimé de Storage puis retiré de la file (zéro reste)');

-- Préparation de l'effacement RGPD d'un enfant : exige authentification récente (A1),
-- puis rend effaçables les pièces encore actives AVANT rgpd_delete_child.
select t.act(:'PA', false); set role authenticated;
select (public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'photo3.jpg', 200000)) ->> 'id' as att3 \gset
-- A4 : p_message_id non nul refusé dans attachment_prepare_upload (pas de contournement).
select t.err($$select public.attachment_prepare_upload('$$ || :'lea' || $$', 'image', 'image/jpeg', 'bypass.jpg', 10000, null, '$$ || :'msg1' || $$')$$,
  'invalid_message', '55 A4 attachment_prepare_upload refuse p_message_id non nul');
-- A4 : l'enfant ne peut pas rattacher une pièce au message du parent ; le cumul > 3 images est refusé.
reset role;
select storage_path as path3 from public.message_attachments where id = :'att3' \gset
select t.act(:'PA', false); set role authenticated;
insert into storage.objects (bucket_id, name, owner, metadata)
values ('message-attachments', :'path3', :'PA', jsonb_build_object('size', 200000, 'mimetype', 'image/jpeg'));
reset role;
select t.act(:'AL', true); set role authenticated;
select t.errstate($$select public.attachment_attach_message(array['$$ || :'att_child' || $$']::uuid[], '$$ || :'msg1' || $$')$$,
  '42501', '55 A4 l''enfant ne peut pas rattacher de pièce au message d''un parent');
reset role;
-- A4 : cumul au-delà de 3 images sur un même message (2 + 2) refusé.
select t.act(:'PA', false); set role authenticated;
insert into public.messages (family_id, child_id, sender, body) values (:'fd', :'lea', 'parent', 'Test cumul 3 images') returning id as msg_cumul \gset
select (public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'c1.jpg', 10000)) ->> 'id' as c1 \gset
select (public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'c2.jpg', 10000)) ->> 'id' as c2 \gset
select (public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'c3.jpg', 10000)) ->> 'id' as c3 \gset
select (public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'c4.jpg', 10000)) ->> 'id' as c4 \gset
reset role;
insert into storage.objects (bucket_id, name, owner, metadata)
select 'message-attachments', storage_path, :'PA', jsonb_build_object('size', 10000, 'mimetype', 'image/jpeg')
  from public.message_attachments where id in (:'c1', :'c2', :'c3', :'c4');
select t.act(:'PA', false); set role authenticated;
select public.attachment_attach_message(array[:'c1', :'c2']::uuid[], :'msg_cumul') \g /dev/null
select t.err($$select public.attachment_attach_message(array['$$ || :'c3' || $$','$$ || :'c4' || $$']::uuid[], '$$ || :'msg_cumul' || $$')$$,
  'too_many_attachments_per_message', '55 A4 attacher 2 + 2 images sur le même message dépasse la limite de 3');
reset role;
delete from storage.objects where bucket_id = 'message-attachments'
  and name in (select storage_path from public.message_attachments where id in (:'c1', :'c2', :'c3', :'c4'));
delete from public.message_attachments where id in (:'c1', :'c2', :'c3', :'c4');
delete from public.messages where id = :'msg_cumul';

-- A1 : attachments_prepare_erasure refuse sans authentification récente (< 10 min) et sans second facteur pour toute la famille.
select t.act3(:'PA', false, 'aal1', interval '20 minutes'); set role authenticated;
select t.err($$select public.attachments_prepare_erasure('$$ || :'fd' || $$', '$$ || :'lea' || $$')$$,
  'reauthentication_needed', '55 A1 attachments_prepare_erasure (enfant) exige une authentification récente');
select t.err($$select public.attachments_prepare_erasure('$$ || :'fd' || $$', null)$$,
  'reauthentication_needed', '55 A1 attachments_prepare_erasure (famille) exige une authentification récente');
reset role;
select t.act3(:'PA', false, 'aal1'); set role authenticated;
select public.attachments_prepare_erasure(:'fd', :'lea') as prep_erase \gset
delete from storage.objects where bucket_id = 'message-attachments' and name = :'path3';
reset role;
select t.ok(exists (select 1 from jsonb_array_elements(:'prep_erase'::jsonb) e where e ->> 'storage_path' = :'path3')
        and not exists (select 1 from storage.objects where bucket_id = 'message-attachments' and name = :'path3'),
  '55 E attachments_prepare_erasure (avec ré-authentification) permet d''effacer les fichiers actifs avant rgpd_delete_child');

-- F — Point D : allowed_mime_types sur le compartiment + contrôle serveur taille/MIME réels
select t.ok((select 'image/jpeg' = any(allowed_mime_types)
                and 'application/pdf' = any(allowed_mime_types)
                and not ('image/svg+xml' = any(allowed_mime_types))
                and not ('application/vnd.android.package-archive' = any(allowed_mime_types))
               from storage.buckets where id = 'message-attachments'),
  '55 F le compartiment message-attachments impose allowed_mime_types (sans SVG ni APK)');

select t.act(:'PA', false); set role authenticated;
select (public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'absent.jpg', 100000)) ->> 'id' as att_no_obj \gset
select (public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'trop-gros-reel.jpg', 100000)) ->> 'id' as att_big_real \gset
select (public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'faux-mime.jpg', 100000)) ->> 'id' as att_bad_mime \gset
insert into public.messages (family_id, child_id, sender, body) values (:'fd', :'lea', 'parent', 'Essai Point D') returning id as msg_d \gset
-- 1) Objet absent dans storage.objects -> refusé
select t.err($$select public.attachment_attach_message(array['$$ || :'att_no_obj' || $$']::uuid[], '$$ || :'msg_d' || $$')$$,
  'attachment_missing', '55 F rattachement refusé si le fichier n''a pas été téléversé dans Storage');
reset role;
select storage_path as path_big from public.message_attachments where id = :'att_big_real' \gset
select storage_path as path_bad from public.message_attachments where id = :'att_bad_mime' \gset
select t.act(:'PA', false); set role authenticated;
-- 2) Taille réelle supérieure à la taille déclarée -> refusé
insert into storage.objects (bucket_id, name, owner, metadata)
values ('message-attachments', :'path_big', :'PA', jsonb_build_object('size', 900000, 'mimetype', 'image/jpeg'));
select t.err($$select public.attachment_attach_message(array['$$ || :'att_big_real' || $$']::uuid[], '$$ || :'msg_d' || $$')$$,
  'attachment_size_mismatch', '55 F rattachement refusé si la taille réelle dans Storage dépasse la taille déclarée');
-- 3) MIME réel interdit (ex. image/svg+xml déguisé) -> refusé
insert into storage.objects (bucket_id, name, owner, metadata)
values ('message-attachments', :'path_bad', :'PA', jsonb_build_object('size', 50000, 'mimetype', 'image/svg+xml'));
select t.err($$select public.attachment_attach_message(array['$$ || :'att_bad_mime' || $$']::uuid[], '$$ || :'msg_d' || $$')$$,
  'attachment_type_forbidden', '55 F rattachement refusé si le MIME réel dans Storage est interdit');
reset role;
delete from storage.objects where bucket_id = 'message-attachments' and name in (:'path_big', :'path_bad');

-- Cas bloquant (Point B.1) : suppression d'un enfant qui a ENCORE un fichier présent (ex. coupure réseau).
-- rgpd_delete_child doit réussir, mettre le chemin en file avec child_id = NULL, et le parent peut purger ensuite.
select t.act(:'PA', false); set role authenticated;
select (public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'photo4-cascade.jpg', 150000)) ->> 'id' as att4 \gset
reset role;
select storage_path as path4 from public.message_attachments where id = :'att4' \gset
select t.act(:'PA', false); set role authenticated;
insert into storage.objects (bucket_id, name, owner, metadata)
values ('message-attachments', :'path4', :'PA', jsonb_build_object('size', 150000, 'mimetype', 'image/jpeg'));
reset role;
select t.act3(:'PA', false, 'aal1'); set role authenticated;
select public.rgpd_delete_child(:'lea') as del_child_res \gset
reset role;
select t.ok((:'del_child_res'::jsonb ->> 'deleted') = 'child'
        and exists (select 1 from app.attachment_purge_queue where family_id = :'fd' and child_id is null and storage_path = :'path4'),
  '55 E2 rgpd_delete_child réussit avec pièce jointe restante et enfile le chemin avec child_id = NULL');
-- C13 : une ligne de file sans enfant (child_id IS NULL) n'est PAS exposée à un autre enfant de la famille, seulement au parent.
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Hugo', 'preteen') returning id as hugo \gset
insert into auth.users (id, is_anonymous) values ('55000000-0000-0000-0000-000000000004', true);
select t.act(:'PA', false); set role authenticated;
select (public.pairing_start(:'fd', :'hugo', 'standard'))->>'code' as code_h \gset
reset role;
select t.act('55000000-0000-0000-0000-000000000004', true); set role authenticated;
select public.pairing_complete(:'code_h', '{"platform":"android","model":"Tablette Hugo"}'::jsonb) \g /dev/null
select public.attachments_expired_paths(:'fd', :'hugo') as exp_hugo \gset
reset role;
select t.ok(not exists (select 1 from jsonb_array_elements(:'exp_hugo'::jsonb) e where e ->> 'storage_path' = :'path4'),
  '55 C13 un autre enfant ne reçoit pas les lignes de file sans child_id qu''il ne peut pas purger');

-- A2 : rgpd_delete_family est refusé tant qu'un fichier de la famille existe encore dans storage.objects.
select t.act3(:'PA', false, 'aal1'); set role authenticated;
select t.err($$select public.rgpd_delete_family('$$ || :'fd' || $$')$$,
  'family_attachments_not_purged', '55 A2 rgpd_delete_family refusé tant qu''un fichier reste dans storage.objects');
reset role;

select t.act(:'PA', false); set role authenticated;
select public.attachments_expired_paths(:'fd', null) as exp_after_child \gset
select t.ok(exists (select 1 from jsonb_array_elements(:'exp_after_child'::jsonb) e where e ->> 'storage_path' = :'path4'),
  '55 E2 la famille retrouve le chemin dans attachments_expired_paths après suppression de l''enfant');
delete from storage.objects where bucket_id = 'message-attachments' and name = :'path4';
select public.attachments_mark_purged(array[(
  select (e ->> 'id')::uuid from jsonb_array_elements(:'exp_after_child'::jsonb) e where e ->> 'storage_path' = :'path4' limit 1
)]) as purged_after_child \gset
reset role;
select t.ok(:purged_after_child = 1
        and not exists (select 1 from app.attachment_purge_queue where storage_path = :'path4')
        and not exists (select 1 from storage.objects where bucket_id = 'message-attachments' and name = :'path4'),
  '55 E2 le parent efface le fichier de l''enfant supprimé puis vide la file');

-- A2 suite : une fois les fichiers effacés de Storage, rgpd_delete_family réussit.
select t.act3(:'PA', false, 'aal1'); set role authenticated;
select public.rgpd_delete_family(:'fd') as del_fam_res \gset
reset role;
select t.ok((:'del_fam_res'::jsonb ->> 'deleted') = 'family',
  '55 A2 rgpd_delete_family réussit une fois tous les fichiers Storage purgés');

-- A2 compte : delete_my_account (action = delete) est lui aussi bloqué tant qu'un fichier reste dans Storage.
insert into storage.objects (bucket_id, name, owner, metadata)
values ('message-attachments', :'fm' || '/00000000-0000-0000-0000-000000000000/reste.jpg', :'PB', jsonb_build_object('size', 1234, 'mimetype', 'image/jpeg'));
select t.act3(:'PB', false, 'aal1'); set role authenticated;
select t.err($$select public.delete_my_account(jsonb_build_array(jsonb_build_object('family_id', '$$ || :'fm' || $$', 'action', 'delete')))$$,
  'family_attachments_not_purged', '55 A2 delete_my_account refusé tant qu''un fichier de la famille reste dans storage.objects');
reset role;
delete from storage.objects where bucket_id = 'message-attachments' and name = :'fm' || '/00000000-0000-0000-0000-000000000000/reste.jpg';
select t.act3(:'PB', false, 'aal1'); set role authenticated;
select public.delete_my_account(jsonb_build_array(jsonb_build_object('family_id', :'fm', 'action', 'delete'))) as del_acc_res \gset
reset role;
select t.ok((:'del_acc_res'::jsonb ->> 'deleted')::boolean = true,
  '55 A2 delete_my_account réussit une fois les fichiers Storage de la famille purgés');

-- Nettoyage des acteurs du test
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id in (:'PA', :'AL', '55000000-0000-0000-0000-000000000004');
