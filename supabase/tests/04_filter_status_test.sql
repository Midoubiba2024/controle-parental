-- =============================================================================
-- Tests LOT 13b — filter_status : état « contourné », demande de réactivation,
-- accusé horodaté par le serveur, consommation de la demande, appareil retiré,
-- notifications bloquées (migration 0037). Lancé par run.sh après 01-03.
-- Crée ses propres acteurs : ne dépend d'aucune donnée des tests précédents.
--
-- Identifiants (convention du banc, cf. en-tête de run.sh) : UUID
-- 13b00000-0000-0000-0000-00000000004N (4 = ce fichier), familles
-- « DURAND 13b-04 » et « LEROY 13b-04 », e-mails *-13b04@exemple.fr (fictifs).
-- Tout ce que ce fichier crée est supprimé à la fin, et vérifié.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

-- Outil de nettoyage : colonnes uuid des tables p_tables — et d'elles SEULES — qui
-- référencent encore l'un des identifiants donnés. p_tables = les tables que le
-- fichier écrit ou fait écrire (convention de run.sh) : une table de rétention d'un
-- autre lot n'est jamais comptée. Une table listée absente de la base fait échouer
-- le test (la liste ne se périme pas en silence). Superutilisateur : la RLS ne
-- masque rien.
create or replace function t.leftovers(p_tables text[], p_ids uuid[])
returns table (tbl text, col text, n bigint) language plpgsql as $$
declare r record; v_tbl text;
begin
  foreach v_tbl in array p_tables loop
    if to_regclass(v_tbl) is null then
      raise exception 'ECHEC t.leftovers : table % introuvable (liste des tables écrites à mettre à jour)', v_tbl;
    end if;
  end loop;
  for r in
    select format('%I.%I', s.nspname, c.relname) as rel, a.attname
      from pg_attribute a
      join pg_class c     on c.oid = a.attrelid
      join pg_namespace s on s.oid = c.relnamespace
     where c.oid in (select to_regclass(x) from unnest(p_tables) x)
       and a.atttypid = 'uuid'::regtype and a.attnum > 0 and not a.attisdropped
     order by 1, 2
  loop
    execute format('select count(*) from %s where %I = any($1)', r.rel, r.attname) into n using p_ids;
    if n > 0 then
      tbl := r.rel; col := r.attname;
      return next;
    end if;
  end loop;
end $$;

\set PD  '13b00000-0000-0000-0000-000000000041'
\set PX  '13b00000-0000-0000-0000-000000000042'
\set AL  '13b00000-0000-0000-0000-000000000043'
\set AX  '13b00000-0000-0000-0000-000000000044'
\set AL2 '13b00000-0000-0000-0000-000000000045'

insert into auth.users (id, email, is_anonymous) values
  (:'PD', 'parent-13b04@exemple.fr', false), (:'PX', 'autre-parent-13b04@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true), (:'AX', true), (:'AL2', true);

-- Famille DURAND : enfant Léa, un téléphone appairé.
select t.act(:'PD', false); set role authenticated;
select (public.create_family('DURAND 13b-04'))->>'id' as fd \gset
insert into public.children (family_id, display_name) values (:'fd', 'Léa') returning id as cl \gset
select (public.pairing_start(:'fd', :'cl', 'standard'))->>'code' as code_l \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as dl \gset
reset role;

-- Autre famille (isolation) : un enfant, un téléphone.
select t.act(:'PX', false); set role authenticated;
select (public.create_family('LEROY 13b-04'))->>'id' as fx \gset
insert into public.children (family_id, display_name) values (:'fx', 'Tom') returning id as cx \gset
select (public.pairing_start(:'fx', :'cx', 'standard'))->>'code' as code_x \gset
reset role;
select t.act(:'AX', true); set role authenticated;
select public.pairing_complete(:'code_x', '{"platform":"android","model":"Téléphone de Tom"}'::jsonb) ->> 'device_id' as dx \gset
reset role;

-- --- L'appareil reporte son état ------------------------------------------------
select t.act(:'AL', true); set role authenticated;
insert into public.filter_status (family_id, child_id, device_id, vpn_active, last_active_at,
                                  reactivation_requested_at, reactivation_notified_at)
values (:'fd', :'cl', :'dl', true, now(), now(), now() + interval '1 day');
reset role;
select t.ok((select reactivation_requested_at is null and reactivation_notified_at is null and bypass_reason is null
               from public.filter_status where device_id = :'dl'),
            'F13B insertion par l''appareil : ni demande de réactivation ni accusé forgés, pas de contournement');

select t.act(:'AL', true); set role authenticated;
update public.filter_status set bypass_reason = 'private_dns' where device_id = :'dl';
reset role;
select t.ok((select vpn_active and bypass_reason = 'private_dns' from public.filter_status where device_id = :'dl'),
            'F13B l''appareil signale l''état « contourné » (DNS privé) alors que le tunnel tourne');

select t.act(:'AL', true); set role authenticated;
select t.errstate($$update public.filter_status set bypass_reason = 'DNS privé !'$$, '23514',
                  'F13B bypass_reason n''accepte qu''un code court (pas de texte libre)');
reset role;

-- Le parent LIT l'état (et l'enfant aussi : transparence).
select t.act(:'PD', false); set role authenticated;
select t.ok((select count(*) from public.filter_status where bypass_reason = 'private_dns') = 1,
            'F13B le parent voit l''état « contourné »');
reset role;

-- --- Notifications bloquées : écrites par l'APPAREIL seulement ---------------------
-- Battement comme l'app (upsert PostgREST : INSERT … ON CONFLICT (device_id) DO UPDATE).
select t.act(:'AL', true); set role authenticated;
insert into public.filter_status (family_id, child_id, device_id, vpn_active, last_active_at, bypass_reason, notifications_blocked)
values (:'fd', :'cl', :'dl', true, now(), 'private_dns', true)
on conflict (device_id) do update
  set vpn_active = excluded.vpn_active, last_active_at = excluded.last_active_at,
      bypass_reason = excluded.bypass_reason, notifications_blocked = excluded.notifications_blocked;
reset role;
select t.ok((select notifications_blocked from public.filter_status where device_id = :'dl'),
            'F13B l''appareil signale que ses alertes de filtrage ne peuvent pas s''afficher (notifications_blocked)');
select t.act(:'PD', false); set role authenticated;
select t.errstate(format($$update public.filter_status set notifications_blocked = false where device_id = %L$$, :'dl'), '42501',
                  'F13B le parent ne peut pas écrire notifications_blocked (colonne de l''appareil)');
reset role;

-- --- Demande de réactivation par le parent ---------------------------------------
select set_config('request.jwt.claims', '', false) \g /dev/null
update public.filter_status set updated_at = now() - interval '1 hour', vpn_active = false, bypass_reason = null,
       last_revoked_at = now() - interval '1 hour'
 where device_id = :'dl';   -- (superutilisateur : met en scène un filtre coupé depuis une heure)
select updated_at as before_upd from public.filter_status where device_id = :'dl' \gset

select t.act(:'PD', false); set role authenticated;
update public.filter_status set reactivation_requested_at = '2000-01-01T00:00:00Z' where device_id = :'dl';
reset role;
select t.ok((select reactivation_requested_at > now() - interval '1 minute' from public.filter_status where device_id = :'dl'),
            'F13B demande de réactivation : acceptée et horodatée par le SERVEUR (pas par le client)');
select t.ok((select updated_at = :'before_upd'::timestamptz from public.filter_status where device_id = :'dl'),
            'F13B la demande du parent ne rafraîchit pas updated_at (dernier signe de vie de l''appareil)');

select t.act(:'PD', false); set role authenticated;
select t.errstate(format($$update public.filter_status set vpn_active = true where device_id = %L$$, :'dl'), '42501',
                  'F13B le parent ne peut pas déclarer le filtre « actif » à la place de l''appareil');
select t.errstate(format($$update public.filter_status set bypass_reason = null, last_active_at = now() where device_id = %L$$, :'dl'), '42501',
                  'F13B le parent ne peut pas modifier l''état reporté par l''appareil');
select t.errstate(format($$update public.filter_status set reactivation_notified_at = now() where device_id = %L$$, :'dl'), '42501',
                  'F13B le parent ne peut pas accuser réception à la place de l''appareil');
reset role;

-- Un parent d'une AUTRE famille ne voit ni ne touche la ligne.
select t.act(:'PX', false); set role authenticated;
select t.ok((select count(*) from public.filter_status where device_id = :'dl') = 0,
            'F13B un parent d''une autre famille ne voit pas l''état du téléphone de Léa');
update public.filter_status set reactivation_requested_at = now() + interval '1 day' where device_id = :'dl';
reset role;
select t.ok((select reactivation_requested_at < now() + interval '1 hour' from public.filter_status where device_id = :'dl'),
            'F13B un parent d''une autre famille ne peut pas demander la réactivation');

-- --- L'appareil lit la demande, l'acquitte, ne peut pas l'effacer ------------------
select reactivation_requested_at as req from public.filter_status where device_id = :'dl' \gset
select t.act(:'AL', true); set role authenticated;
select t.ok((select reactivation_requested_at is not null from public.filter_status where device_id = :'dl'),
            'F13B l''appareil de Léa lit la demande de réactivation');
update public.filter_status set reactivation_notified_at = now(), reactivation_requested_at = null where device_id = :'dl';
reset role;
select t.ok((select reactivation_notified_at is not null and reactivation_requested_at = :'req'::timestamptz
               from public.filter_status where device_id = :'dl'),
            'F13B l''appareil accuse réception ; il ne peut ni effacer ni modifier la demande du parent');

-- C15/C21 : accusé horodaté par le SERVEUR. now() est figé pendant une transaction :
-- l'écriture et la vérification se font dans la MÊME transaction.
begin;
select t.act(:'AL', true) \g /dev/null
set role authenticated;
update public.filter_status set reactivation_notified_at = now() + interval '1 day' where device_id = :'dl';
reset role;
select t.ok((select reactivation_notified_at = now() from public.filter_status where device_id = :'dl'),
            'F13B accusé envoyé avec une date FUTURE par l''appareil : le serveur stocke SA date (now())');
commit;

select reactivation_notified_at as ack1 from public.filter_status where device_id = :'dl' \gset
select t.act(:'AL', true); set role authenticated;
update public.filter_status set reactivation_notified_at = null where device_id = :'dl';
reset role;
select t.ok((select reactivation_notified_at = :'ack1'::timestamptz from public.filter_status where device_id = :'dl'),
            'F13B l''appareil ne peut pas effacer son accusé de réception');

-- C11 : une NOUVELLE demande du parent remet l'accusé à NULL (un ancien accusé
-- n'est jamais attribué à la nouvelle demande). L'appareil accuse d'abord
-- réception de la demande en cours (accusé non nul juste avant).
select t.act(:'AL', true); set role authenticated;
update public.filter_status set reactivation_notified_at = now() where device_id = :'dl';
reset role;
select t.ok((select reactivation_notified_at is not null from public.filter_status where device_id = :'dl'),
            'F13B l''appareil accuse réception de la demande en cours');
select t.act(:'PD', false); set role authenticated;
update public.filter_status set reactivation_requested_at = now() where device_id = :'dl';
reset role;
select t.ok((select reactivation_requested_at > :'req'::timestamptz and reactivation_notified_at is null
               from public.filter_status where device_id = :'dl'),
            'F13B nouvelle demande du parent : l''accusé précédent est remis à NULL');

-- La console compare notified_at >= requested_at SANS tolérance : vrai même si
-- l'horloge de l'appareil retarde (deux dates du serveur).
select t.act(:'AL', true); set role authenticated;
update public.filter_status set reactivation_notified_at = now() - interval '5 minutes' where device_id = :'dl';
reset role;
select t.ok((select reactivation_notified_at >= reactivation_requested_at from public.filter_status where device_id = :'dl'),
            'F13B accusé d''un appareil dont l''horloge RETARDE : notified_at >= requested_at (horloge du serveur)');

-- --- C14/B19 : consommation de la demande par le retour du filtre --------------------
-- Pendant la coupure (vpn_active reste false, ex. un autre VPN occupe la place),
-- un battement ne l'efface pas.
select reactivation_requested_at as req2 from public.filter_status where device_id = :'dl' \gset
select t.act(:'AL', true); set role authenticated;
insert into public.filter_status (family_id, child_id, device_id, vpn_active, bypass_reason, notifications_blocked)
values (:'fd', :'cl', :'dl', false, 'other_vpn', false)
on conflict (device_id) do update
  set vpn_active = excluded.vpn_active, bypass_reason = excluded.bypass_reason,
      notifications_blocked = excluded.notifications_blocked;
reset role;
select t.ok((select not vpn_active and bypass_reason = 'other_vpn' and reactivation_requested_at = :'req2'::timestamptz
               from public.filter_status where device_id = :'dl'),
            'F13B battement pendant la coupure (vpn_active reste false) : la demande est conservée');
select t.act(:'AL', true); set role authenticated;
update public.filter_status set reactivation_requested_at = '2000-01-01T00:00:00Z', vpn_active = false where device_id = :'dl';
reset role;
select t.ok((select reactivation_requested_at = :'req2'::timestamptz from public.filter_status where device_id = :'dl'),
            'F13B appareil inactif (vpn_active false) : il ne peut pas forger la date de la demande');

-- Le filtre redevient actif (false → true) : la demande est satisfaite.
select t.act(:'AL', true); set role authenticated;
insert into public.filter_status (family_id, child_id, device_id, vpn_active, last_active_at, bypass_reason, notifications_blocked)
values (:'fd', :'cl', :'dl', true, now(), null, false)
on conflict (device_id) do update
  set vpn_active = excluded.vpn_active, last_active_at = excluded.last_active_at,
      bypass_reason = excluded.bypass_reason, notifications_blocked = excluded.notifications_blocked;
reset role;
select t.ok((select vpn_active and updated_at > :'before_upd'::timestamptz and reactivation_requested_at is null
                    and reactivation_notified_at is not null and notifications_blocked = false
               from public.filter_status where device_id = :'dl'),
            'F13B battement « filtre de nouveau actif » (false → true) : updated_at avance, la demande est consommée, l''accusé reste');

-- Demande qui traîne alors que la ligne est DÉJÀ active (ex. contournée par le DNS
-- privé) : le battement « actif » suivant (true → true) la consomme aussi. Battement
-- comme l'app : il n'écrit PAS reactivation_requested_at (c'est la garde qui consomme).
select t.act(:'PD', false); set role authenticated;
update public.filter_status set reactivation_requested_at = now() where device_id = :'dl';
reset role;
select t.ok((select vpn_active and reactivation_requested_at is not null from public.filter_status where device_id = :'dl'),
            'F13B demande du parent alors que la ligne est déjà active : enregistrée');
select t.act(:'AL', true); set role authenticated;
insert into public.filter_status (family_id, child_id, device_id, vpn_active, last_active_at, bypass_reason, notifications_blocked)
values (:'fd', :'cl', :'dl', true, now(), 'private_dns', false)
on conflict (device_id) do update
  set vpn_active = excluded.vpn_active, last_active_at = excluded.last_active_at,
      bypass_reason = excluded.bypass_reason, notifications_blocked = excluded.notifications_blocked;
reset role;
select t.ok((select vpn_active and bypass_reason = 'private_dns' and reactivation_requested_at is null
               from public.filter_status where device_id = :'dl'),
            'F13B battement true → true (tunnel déjà actif, contourné) : la demande qui traînait est consommée');

-- L'appareil d'une autre famille ne voit ni ne modifie la ligne de Léa.
select t.act(:'AX', true); set role authenticated;
select t.ok((select count(*) from public.filter_status where device_id = :'dl') = 0,
            'F13B l''appareil d''un autre enfant ne voit pas l''état du téléphone de Léa');
update public.filter_status set vpn_active = false where device_id = :'dl';
reset role;
select t.ok((select vpn_active from public.filter_status where device_id = :'dl'),
            'F13B l''appareil d''un autre enfant ne peut pas modifier l''état du téléphone de Léa');

-- --- B18 : appareil RETIRÉ → plus de demande de réactivation -----------------------
select t.act(:'PD', false); set role authenticated;
select (public.pairing_start(:'fd', :'cl', 'standard'))->>'code' as code_l2 \gset
reset role;
select t.act(:'AL2', true); set role authenticated;
select public.pairing_complete(:'code_l2', '{"platform":"android","model":"Tablette de Léa"}'::jsonb) ->> 'device_id' as dl2 \gset
insert into public.filter_status (family_id, child_id, device_id, vpn_active, last_revoked_at)
values (:'fd', :'cl', :'dl2', false, now());
reset role;
select t.act(:'PD', false); set role authenticated;
update public.devices set revoked_at = now() where id = :'dl2';
select t.errstate(format($$update public.filter_status set reactivation_requested_at = now() where device_id = %L$$, :'dl2'), '42501',
                  'F13B appareil RETIRÉ : la demande de réactivation est refusée');
reset role;

-- La fonction de garde suit les règles du dépôt.
select t.ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc
              where oid = 'app.filter_status_guard()'::regprocedure),
            'F13B app.filter_status_guard : SECURITY DEFINER avec search_path vide');
select t.ok(not has_function_privilege('anon', 'app.filter_status_guard()', 'execute'),
            'F13B app.filter_status_guard : non exécutable par anon');

-- --- Nettoyage : tout ce que ce fichier a créé ----------------------------------------
-- Familles → cascade (enfants, appareils, filter_status, codes, appartenances,
-- audit_log : append-only pour son CONTENU, mais sa suppression en cascade avec la
-- famille est permise — RGPD). Puis comptes auth (→ app.pairing_attempts en cascade).
-- Vérification limitée aux tables que CE fichier écrit ou fait écrire (écritures
-- directes, RPC create_family / pairing_start / pairing_complete, triggers d'audit,
-- cascades) — relevé tenu à jour avec le fichier, cf. convention de run.sh.
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.filter_status}'
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id in (:'fd', :'fx');
delete from auth.users where id in (:'PD', :'PX', :'AL', :'AX', :'AL2');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'PD', :'PX', :'AL', :'AX', :'AL2', :'fd', :'fx', :'cl', :'cx', :'dl', :'dx', :'dl2']::uuid[]) \gset
select t.ok(:'restes' = '',
            'F13B nettoyage : plus aucune ligne des tables écrites par le fichier ne référence ses familles, enfants, appareils et comptes'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
