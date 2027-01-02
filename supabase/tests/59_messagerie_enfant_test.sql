-- =============================================================================
-- Tests de 0121 — messagerie de l'enfant (docs/31-MESSAGERIE-ENFANT.md) :
-- répondre, réagir, masquer. Données fictives : « DURAND 59 » (Léa, Hugo).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
begin;

\set P  '59000000-0000-0000-0000-000000000001'
\set X  '59000000-0000-0000-0000-000000000002'
\set L1 '59000000-0000-0000-0000-000000000011'
\set L2 '59000000-0000-0000-0000-000000000012'
\set H  '59000000-0000-0000-0000-000000000013'
\set AX '59000000-0000-0000-0000-000000000014'
\set coeur '❤️'
\set pouce '👍'
\set rire  '😂'

insert into auth.users (id, email, is_anonymous) values
  (:'P', 'parent-59@exemple.fr', false), (:'X', 'autre-59@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'L1', true), (:'L2', true), (:'H', true), (:'AX', true);

select t.act(:'X', false); set role authenticated;
select (public.create_family('MARTIN 59'))->>'id' as fx \gset
insert into public.children (family_id, display_name, age_profile) values (:'fx', 'Tom', 'preteen') returning id as tom \gset
select (public.pairing_start(:'fx', :'tom', 'standard'))->>'code' as code_x \gset
reset role;
select t.act(:'AX', true); set role authenticated;
select public.pairing_complete(:'code_x', '{"platform":"android","model":"Téléphone de Tom"}') \g /dev/null
reset role;

select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 59'))->>'id' as f \gset
insert into public.children (family_id, display_name, age_profile) values (:'f', 'Léa', 'preteen') returning id as lea \gset
insert into public.children (family_id, display_name, age_profile) values (:'f', 'Hugo', 'preteen') returning id as hugo \gset
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as code_l1 \gset
select (public.pairing_start(:'f', :'hugo', 'standard'))->>'code' as code_h \gset
reset role;
select t.act(:'L1', true); set role authenticated;
select public.pairing_complete(:'code_l1', '{"platform":"android","model":"Téléphone de Léa"}') ->> 'device_id' as d1 \gset
reset role;
select t.act(:'H', true); set role authenticated;
select public.pairing_complete(:'code_h', '{"platform":"android","model":"Tablette de Hugo"}') \g /dev/null
reset role;
select t.act(:'P', false); set role authenticated;
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as code_l2 \gset
reset role;
select t.act(:'L2', true); set role authenticated;
select public.pairing_complete(:'code_l2', '{"platform":"android","model":"Tablette de Léa"}') ->> 'device_id' as d2 \gset
reset role;

-- Fil : m1, m2 (parent), m3 (Léa), m4 (parent, pièce jointe), mh (Hugo).
select t.act(:'P', false); set role authenticated;
insert into public.messages (family_id, child_id, sender, body, created_at)
  values (:'f', :'lea', 'parent', 'Tu rentres à quelle heure ?', now() - interval '50 minutes') returning id as m1 \gset
insert into public.messages (family_id, child_id, sender, body, created_at)
  values (:'f', :'lea', 'parent', 'Prends ton écharpe', now() - interval '40 minutes') returning id as m2 \gset
insert into public.messages (family_id, child_id, sender, body, created_at)
  values (:'f', :'hugo', 'parent', 'Coucou Hugo', now() - interval '35 minutes') returning id as mh \gset
reset role;

-- A — Répondre : le message cité est du même enfant.
select t.act(:'L1', true); set role authenticated;
insert into public.messages (family_id, child_id, sender, body, reply_to, created_at)
  values (:'f', :'lea', 'child', 'À 18 h', :'m1', now() - interval '30 minutes') returning id as m3 \gset
select t.ok((select reply_to = :'m1' from public.messages where id = :'m3'), '59 A l''enfant répond à un message précis');
select t.err(format('insert into public.messages (family_id, child_id, sender, body, reply_to) values (%L,%L,%L,%L,%L)',
  :'f', :'lea', 'child', 'x', :'mh'), 'invalid_reply_to', '59 A citer un message du frère est refusé');
select t.err(format('insert into public.messages (family_id, child_id, sender, body, child_hidden_at) values (%L,%L,%L,%L,now())',
  :'f', :'lea', 'child', 'x'), 'child_hidden_at', '59 A un message ne naît pas masqué');
reset role;
select t.act(:'P', false); set role authenticated;
insert into public.messages (family_id, child_id, sender, body, reply_to, created_at)
  values (:'f', :'lea', 'parent', 'Regarde le plan', :'m3', now() - interval '20 minutes') returning id as m4 \gset
select t.err(format('insert into public.messages (family_id, child_id, sender, body, reply_to) values (%L,%L,%L,%L,%L)',
  :'f', :'lea', 'parent', 'x', :'mh'), 'invalid_reply_to', '59 A le parent ne cite pas non plus à travers deux enfants');
select t.err(format('insert into public.messages (family_id, child_id, sender, body, reply_to) values (%L,%L,%L,%L,%L)',
  :'f', :'lea', 'parent', 'x', gen_random_uuid()), 'invalid_reply_to', '59 A message cité inconnu : refusé');

-- B — Personne n'écrit les nouvelles colonnes ni la table des réactions.
select t.err(format('update public.messages set child_hidden_at = now() where id = %L', :'m1'),
  'permission denied', '59 B le parent n''écrit pas child_hidden_at');
select t.err(format('update public.messages set reply_to = null where id = %L', :'m4'),
  'permission denied', '59 B le parent ne réécrit pas reply_to');
select t.err(format('insert into public.message_reactions (message_id, family_id, child_id, author_kind, user_id, emoji) values (%L,%L,%L,%L,%L,%L)',
  :'m1', :'f', :'lea', 'parent', :'P', :'coeur'), 'permission denied', '59 B pas d''insertion directe de réaction');

select public.attachment_prepare_upload(:'lea', 'image', 'image/jpeg', 'plan.jpg', 1000) ->> 'id' as att \gset
reset role;
select storage_path as chemin from public.message_attachments where id = :'att' \gset
select t.act(:'P', false); set role authenticated;
insert into storage.objects (bucket_id, name, owner, metadata)
  values ('message-attachments', :'chemin', :'P', '{"size":1000,"mimetype":"image/jpeg"}');
select public.attachment_attach_message(array[:'att']::uuid[], :'m4') \g /dev/null

-- C — Réagir.
select public.message_react(:'m3', :'coeur');
select public.message_react(:'m4', :'pouce');
select public.message_react(:'m3', :'pouce');
select t.ok((select count(*) = 1 and bool_and(emoji = :'pouce' and author_kind = 'parent' and child_id = :'lea')
               from public.message_reactions where message_id = :'m3'), '59 C une seule réaction par personne, remplacée');
select public.message_react(:'m3', U&'\2764');
select t.ok((select emoji = :'coeur' from public.message_reactions where message_id = :'m3'), '59 C cœur sans sélecteur de variante normalisé');
select t.err(format('select public.message_react(%L, %L)', :'m3', 'x'), 'invalid_emoji', '59 C émoji hors de la liste refusé');
reset role;
select t.act(:'L1', true); set role authenticated;
select public.message_react(:'m4', :'rire');
select public.message_react(:'m2', :'coeur');
reset role;
select t.act(:'L2', true); set role authenticated;
select public.message_react(:'m4', :'coeur');
select t.ok((select count(*) = 1 and bool_and(emoji = :'coeur' and user_id = :'L2')
               from public.message_reactions where message_id = :'m4' and author_kind = 'child'),
  '59 C deux téléphones, un seul enfant : une seule réaction');
select t.ok((select count(*) = 2 from public.message_reactions where message_id = :'m4'), '59 C l''enfant voit aussi la réaction du parent');
select public.message_react(:'m2', null);
select t.ok(not exists (select 1 from public.message_reactions where message_id = :'m2'), '59 C null retire la réaction');
select public.message_react(:'m2', :'pouce');
select t.err(format('delete from public.message_reactions where message_id = %L', :'m3'), 'permission denied', '59 C pas d''effacement direct');
select t.err(format('update public.message_reactions set emoji = %L', :'rire'), 'permission denied', '59 C pas de modification directe');
select t.err(format('select public.message_react(%L, %L)', :'mh', :'coeur'), 'forbidden', '59 C pas de réaction dans la conversation du frère');
reset role;

-- D — Autre famille : rien à voir, rien à faire.
select t.act(:'X', false); set role authenticated;
select t.err(format('select public.message_react(%L, %L)', :'m1', :'coeur'), 'forbidden', '59 D autre famille : parent sans réaction');
select t.err(format('select public.message_react(%L, null)', :'m3'), 'forbidden', '59 D autre famille : parent ne retire rien');
select t.ok(not exists (select 1 from public.message_reactions where child_id = :'lea'), '59 D autre famille : réactions invisibles');
reset role;
select t.act(:'AX', true); set role authenticated;
select t.err(format('select public.message_react(%L, %L)', :'m1', :'coeur'), 'forbidden', '59 D autre famille : téléphone sans réaction');
select t.ok(public.messages_hide_for_child(array[:'m1']::uuid[]) = 0, '59 D autre famille : le téléphone ne masque rien');
select t.ok(not exists (select 1 from public.message_reactions where child_id = :'lea'), '59 D autre famille : téléphone ne voit rien');
reset role;
select t.act(:'H', true); set role authenticated;
select t.ok(public.messages_hide_for_child(array[:'m1', :'m3']::uuid[]) = 0, '59 D le frère ne masque rien chez Léa');
reset role;
select t.act(:'P', false); set role authenticated;
select t.err(format('select public.messages_hide_for_child(array[%L]::uuid[])', :'m1'), 'forbidden', '59 D un parent ne peut pas masquer');
select t.err('select public.messages_hide_for_child(null, now())', 'forbidden', '59 D un parent ne peut pas « tout effacer » côté enfant');
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
set role anon;
select t.err(format('select public.messages_hide_for_child(array[%L]::uuid[])', :'m1'), 'permission denied', '59 D anon : masquage fermé');
select t.err(format('select public.message_react(%L, null)', :'m1'), 'permission denied', '59 D anon : réaction fermée');
select t.err('select * from public.message_reactions', 'permission denied', '59 D anon : table fermée');
reset role;
select t.ok((select count(*) = 0 from public.messages where child_id in (:'lea', :'hugo') and child_hidden_at is not null),
  '59 D aucune de ces tentatives n''a masqué quoi que ce soit');

-- E — Masquer : m1 et m4 (dont la pièce jointe).
select t.act(:'L1', true); set role authenticated;
select t.err('select public.messages_hide_for_child()', 'invalid_scope', '59 E ni identifiants ni date : refusé');
select t.err(format('select public.messages_hide_for_child(array[%L]::uuid[], now())', :'m1'), 'invalid_scope', '59 E les deux : refusé');
select t.ok(exists (select 1 from storage.objects where name = :'chemin'), '59 E avant : l''enfant lit la pièce jointe');
select t.ok(public.messages_hide_for_child(array[:'m1', :'m4', :'mh']::uuid[]) = 2, '59 E deux messages masqués (pas celui du frère)');
select t.ok(public.messages_hide_for_child(array[:'m1', :'m4']::uuid[]) = 0, '59 E rejouable sans effet');
select t.ok(not exists (select 1 from public.messages where id in (:'m1', :'m4')), '59 E l''enfant ne les lit plus');
select t.ok(not exists (select 1 from public.message_attachments where id = :'att'), '59 E ni la pièce jointe (table)');
select t.ok(not exists (select 1 from storage.objects where name = :'chemin'), '59 E ni la pièce jointe (stockage)');
select t.ok(not exists (select 1 from public.message_reactions where message_id in (:'m1', :'m4')), '59 E ni leurs réactions');
select t.err(format('select public.message_react(%L, %L)', :'m4', :'coeur'), 'forbidden', '59 E plus de réaction sur un message masqué');
select t.err(format('insert into public.messages (family_id, child_id, sender, body, reply_to) values (%L,%L,%L,%L,%L)',
  :'f', :'lea', 'child', 'Réponse au masqué', :'m1'), 'invalid_reply_to', '59 E l''enfant ne répond pas à un message qu''il a masqué');
-- UPDATE sans filtre : le message masqué, jamais lu, ne change pas d'état.
update public.messages set read_at = now();
reset role;
select t.ok((select read_at is null from public.messages where id = :'m1')
        and (select read_at is not null from public.messages where id = :'m2'), '59 E masquer ne change pas « lu »');
select t.act(:'L2', true); set role authenticated;
select t.ok((select count(*) = 2 from public.messages where child_id = :'lea'), '59 E disparus de tous les téléphones de l''enfant');
reset role;
select t.act(:'P', false); set role authenticated;
select t.ok((select count(*) = 4 from public.messages where child_id = :'lea'), '59 E le parent garde tout');
select t.ok(exists (select 1 from public.message_attachments where id = :'att')
        and exists (select 1 from storage.objects where name = :'chemin'), '59 E le parent garde la pièce jointe');
select t.ok((select count(*) = 2 from public.message_reactions where message_id = :'m4'), '59 E le parent voit toujours les réactions');
reset role;
select t.err(format('update public.messages set child_hidden_at = null where id = %L', :'m1'),
  'masquage est définitif', '59 E masquage irréversible, même pour le serveur');

-- F — Pièce masquée expirée : l'enfant ne la reçoit pas à purger.
update public.message_attachments set expires_at = now() - interval '1 day' where id = :'att';
select t.act(:'L1', true); set role authenticated;
select t.ok(public.attachments_expired_paths(null, :'lea')::text not like '%' || :'chemin' || '%', '59 F chemin expiré non remis à l''enfant');
select t.ok(not exists (select 1 from storage.objects where name = :'chemin'), '59 F fichier expiré toujours illisible');
reset role;
update public.message_attachments set expires_at = now() + interval '1 day' where id = :'att';

-- G — Tout effacer s'arrête au dernier message affiché.
select t.act(:'P', false); set role authenticated;
insert into public.messages (family_id, child_id, sender, body, created_at)
  values (:'f', :'lea', 'parent', 'Arrivé entre-temps', now()) returning id as m5 \gset
reset role;
select created_at as vu from public.messages where id = :'m3' \gset
select t.act(:'L1', true); set role authenticated;
select t.ok(public.messages_hide_for_child(null, :'vu') = 2, '59 G m2 et m3 masqués');
select t.ok((select array_agg(id) = array[:'m5']::uuid[] from public.messages), '59 G le message arrivé après reste');
reset role;

-- H — Le parent efface : citation vidée, réactions et pièce jointe suivent.
select t.act(:'P', false); set role authenticated;
select public.history_erase('messages', :'lea', p_ids => array[:'m3']::uuid[]) \g /dev/null
select t.ok((select r.reply_to is not null and not exists (select 1 from public.messages c where c.id = r.reply_to)
  from public.messages r where r.id = :'m4'), '59 H message cité effacé : la réponse s''en souvient (« Message effacé »)');
select public.history_erase('messages', :'lea', p_ids => array[:'m4']::uuid[]) \g /dev/null
select t.ok(not exists (select 1 from public.message_reactions where message_id in (:'m3', :'m4')), '59 H réactions effacées avec le message');
select t.ok(exists (select 1 from storage.objects where name = :'chemin'), '59 H le parent voit encore le fichier en file');
reset role;
select t.act(:'L1', true); set role authenticated;
delete from storage.objects where bucket_id = 'message-attachments' and name = :'chemin';
select t.ok(not exists (select 1 from storage.objects where name = :'chemin')
        and public.attachments_expired_paths(null, :'lea')::text not like '%' || :'chemin' || '%',
  '59 H en file d''effacement, la pièce masquée reste illisible à l''enfant');
reset role;
select t.ok(exists (select 1 from storage.objects where name = :'chemin'), '59 H l''enfant ne peut pas supprimer le fichier masqué');
select t.act(:'P', false); set role authenticated;
select (e ->> 'id')::uuid as qid
  from jsonb_array_elements(public.attachments_expired_paths(:'f', :'lea')) e
 where e ->> 'storage_path' = :'chemin' \gset
select t.ok(public.attachments_mark_purged(array[:'qid']::uuid[]) = 0, '59 H tant que le fichier est là, la file ne se vide pas');
delete from storage.objects where bucket_id = 'message-attachments' and name = :'chemin';
select t.ok(public.attachments_mark_purged(array[:'qid']::uuid[]) = 1
        and not exists (select 1 from storage.objects where name = :'chemin'),
  '59 H le parent purge réellement le fichier masqué et vide la file');
reset role;

-- I — Export.
select t.act(:'P', false); set role authenticated;
select public.message_react(:'m5', :'pouce');
select t.ok(public.export_child_data(:'lea') -> 'message_reactions' @> jsonb_build_array(jsonb_build_object('message_id', :'m5', 'author_kind', 'parent')),
  '59 I l''export contient les réactions');
reset role;

-- J — Téléphone désappairé : plus rien.
update public.devices set revoked_at = now() where id in (:'d1', :'d2');
select t.act(:'L1', true); set role authenticated;
select t.ok(not exists (select 1 from public.messages) and not exists (select 1 from public.message_reactions),
  '59 J désappairé : aucune lecture');
select t.err(format('select public.message_react(%L, %L)', :'m5', :'coeur'), 'forbidden', '59 J désappairé : aucune réaction');
select t.err(format('select public.messages_hide_for_child(array[%L]::uuid[])', :'m5'), 'forbidden', '59 J désappairé : aucun masquage');
reset role;

-- K — Effacer l'enfant emporte tout, citations et réactions comprises (et le parent peut encore citer un message masqué).
select t.act(:'P', false); set role authenticated;
insert into public.messages (family_id, child_id, sender, body, reply_to) values (:'f', :'lea', 'parent', 'Suite du masqué', :'m1') returning reply_to = :'m1' as ok_parent_reply \gset
select t.ok(:'ok_parent_reply'::boolean, '59 K le parent peut toujours répondre à un message masqué par l''enfant');
insert into public.messages (family_id, child_id, sender, body, reply_to) values (:'f', :'lea', 'parent', 'Dernier', :'m5');
select public.rgpd_delete_child(:'lea') \g /dev/null
reset role;
select t.ok(not exists (select 1 from public.messages where child_id = :'lea')
        and not exists (select 1 from public.message_reactions where child_id = :'lea'), '59 K effacement de l''enfant complet');
rollback;
