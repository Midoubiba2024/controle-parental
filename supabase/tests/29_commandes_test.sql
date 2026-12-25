-- =============================================================================
-- Tests LOT 29 — commandes immédiates de la page « Règles d'accès » :
--   * une commande identique à la dernière de son groupe, encore en attente, est
--     refusée (0090, app.commands_before_insert) — sans jamais bloquer le dernier
--     ordre du parent (« Reprendre », « Pause », « Reprendre ») ;
--   * choix du son d'un message : payload.sound (0090) ;
--   * heure du serveur pour la console : public.server_now() (0091).
-- Lancé tout seul par run.sh (section 4c terdecies), avec les outils t.* de 01 et 08.
-- Crée ses propres acteurs : ne dépend d'aucune donnée des tests précédents.
--
-- Identifiants (convention du banc, cf. en-tête de run.sh) : UUID
-- 29000000-0000-0000-0000-00000000001N (1 = ce fichier), familles
-- « DURAND 29-01 » (enfant Léa) et « LEROY 29-01 », e-mails *-2901@exemple.fr
-- (fictifs). Tout ce que ce fichier crée est supprimé à la fin, et vérifié.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PD  '29000000-0000-0000-0000-000000000011'
\set PX  '29000000-0000-0000-0000-000000000012'
\set DA  '29000000-0000-0000-0000-000000000013'
\set DB  '29000000-0000-0000-0000-000000000014'
\set DX  '29000000-0000-0000-0000-000000000015'

-- Envoi d'une commande À LÉA, comme la console : INSERT sous RLS, rôle courant.
create or replace function t.l29_envoi(p_device uuid, p_type text, p_payload jsonb default '{}')
returns uuid language plpgsql as $$
declare v_id uuid;
begin
  insert into public.commands (family_id, child_id, device_id, type, payload)
    values (current_setting('t.l29_family')::uuid, current_setting('t.l29_child')::uuid,
            p_device, p_type::app.command_type, p_payload)
    returning id into v_id;
  return v_id;
end $$;

-- Même envoi, qui DOIT être refusé comme doublon : SQLSTATE et message exacts (la
-- console traduit le message).
create or replace function t.l29_refus(p_device uuid, p_type text, p_payload jsonb, p_msg text)
returns void language plpgsql as $$
begin
  begin
    perform t.l29_envoi(p_device, p_type, p_payload);
  exception when others then
    if sqlstate = '23505' and sqlerrm = 'command_already_pending' then
      raise notice 'OK  %', p_msg;
      return;
    end if;
    raise exception 'ECHEC % : % « % »', p_msg, sqlstate, sqlerrm;
  end;
  raise exception 'ECHEC % : commande acceptée', p_msg;
end $$;

select t.noact();
insert into auth.users (id, email, is_anonymous) values
  (:'PD', 'parent-2901@exemple.fr', false),
  (:'PX', 'autre-parent-2901@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'DA', true), (:'DB', true), (:'DX', true);

-- Famille DURAND : Léa, deux téléphones (A et B). Autre famille : un téléphone X.
select t.act(:'PD', false); set role authenticated;
select (public.create_family('DURAND 29-01'))->>'id' as fd \gset
insert into public.children (family_id, display_name) values (:'fd', 'Léa') returning id as lea \gset
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code_a \gset
reset role;
select t.act(:'DA', true); set role authenticated;
select public.pairing_complete(:'code_a', '{"platform":"android","model":"Téléphone A"}'::jsonb) ->> 'device_id' as dev_a \gset
reset role;
select t.act(:'PD', false); set role authenticated;
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code_b \gset
reset role;
select t.act(:'DB', true); set role authenticated;
select public.pairing_complete(:'code_b', '{"platform":"android","model":"Téléphone B"}'::jsonb) ->> 'device_id' as dev_b \gset
reset role;
select t.act(:'PX', false); set role authenticated;
select (public.create_family('LEROY 29-01'))->>'id' as fx \gset
insert into public.children (family_id, display_name) values (:'fx', 'Enfant voisin') returning id as cx \gset
select (public.pairing_start(:'fx', :'cx', 'standard'))->>'code' as code_x \gset
reset role;
select t.act(:'DX', true); set role authenticated;
select public.pairing_complete(:'code_x', '{"platform":"android","model":"Téléphone X"}'::jsonb) ->> 'device_id' as dev_x \gset
reset role;
select t.ok(:'dev_a' is not null and :'dev_b' is not null and :'dev_x' is not null, 'L29 mise en place : trois appareils appairés');
select set_config('t.l29_family', :'fd', false), set_config('t.l29_child', :'lea', false) \g /dev/null

-- =============================================================================
-- D1 — Un second appui identique, tant que le premier attend : refusé
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
select t.l29_envoi(:'dev_a', 'lock_now') \g /dev/null
select t.l29_refus(:'dev_a', 'lock_now', '{}', 'D1 « Verrouiller » déjà en attente : le second est refusé');
select t.l29_envoi(:'dev_a', 'pause') \g /dev/null
select t.l29_refus(:'dev_a', 'pause', '{}', 'D1 « Pause » (jusqu''à reprise) déjà en attente : refusée');
select t.l29_envoi(:'dev_a', 'pause', '{"duration_minutes": 30}') \g /dev/null
select t.l29_refus(:'dev_a', 'pause', '{"duration_minutes": 30}', 'D1 « Pause » de 30 minutes déjà en attente : refusée (une autre durée était acceptée)');
select t.l29_envoi(:'dev_a', 'resume') \g /dev/null
select t.l29_refus(:'dev_a', 'resume', '{}', 'D1 « Reprendre » déjà en attente : refusé');
select t.l29_envoi(:'dev_a', 'ring') \g /dev/null
select t.l29_refus(:'dev_a', 'ring', '{}', 'D1 « Faire sonner » déjà en attente : refusé');
select t.l29_envoi(:'dev_a', 'ring_stop') \g /dev/null
select t.l29_refus(:'dev_a', 'ring_stop', '{}', 'D1 « Arrêter la sonnerie » déjà en attente : refusé');
select t.ok((select count(*) = 6 and bool_and(status::text = 'pending') from public.commands where device_id = :'dev_a'),
            'D1 une seule ligne par commande : six envoyées, aucun doublon');

-- =============================================================================
-- D2 — Le DERNIER ordre du parent passe toujours
-- =============================================================================
-- Un téléphone éteint relèvera tout d'un coup, dans l'ordre : il ne doit pas finir en
-- pause contre le dernier ordre reçu. La dernière commande du groupe est « Reprendre ».
select t.l29_envoi(:'dev_a', 'pause') \g /dev/null
select t.l29_envoi(:'dev_a', 'resume') \g /dev/null
select t.ok((select string_agg(type::text, ',' order by created_at) = 'resume,pause,resume'
             from (select type, created_at from public.commands
                    where device_id = :'dev_a' and type::text in ('pause', 'resume', 'lock_now')
                    order by created_at desc limit 3) d),
            'D2 « Reprendre », « Pause », « Reprendre » : les trois sont acceptées, dans cet ordre');
select t.l29_envoi(:'dev_a', 'ring') \g /dev/null
select t.ok((select type::text = 'ring' from public.commands
              where device_id = :'dev_a' and type::text in ('ring', 'ring_stop') order by created_at desc limit 1),
            'D2 « Faire sonner », « Arrêter la sonnerie », « Faire sonner » : accepté');
select t.l29_refus(:'dev_a', 'resume', '{}', 'D2 une commande d''un autre groupe entre-temps (sonnerie) ne cache pas le doublon');

-- =============================================================================
-- D3 — Message : refusé seulement si le MÊME message attend déjà
-- =============================================================================
select t.l29_envoi(:'dev_a', 'message', '{"message": "Viens dîner", "level": "important", "sound": true}') \g /dev/null
select t.l29_envoi(:'dev_a', 'message', '{"message": "Rentre avant 19 h", "level": "important", "sound": true}') \g /dev/null
select t.l29_refus(:'dev_a', 'message', '{"message": "Viens dîner", "level": "important", "sound": true}',
                   'D3 même message encore en attente : refusé, même si un autre message est parti depuis');
select t.l29_refus(:'dev_a', 'message', '{"sound": true, "level": "important", "message": "Viens dîner"}',
                   'D3 même message, champs dans un autre ordre : refusé');
select t.l29_envoi(:'dev_a', 'message', '{"message": "Viens dîner", "level": "important", "sound": false}') \g /dev/null
select t.l29_envoi(:'dev_a', 'message', '{"message": "Viens dîner", "level": "normal", "sound": true}') \g /dev/null
-- Console déjà en service (avant ce lot) : elle n'envoie pas « sound ».
select t.l29_envoi(:'dev_a', 'message', '{"message": "Viens dîner", "level": "important"}') \g /dev/null
select t.ok((select count(*) = 5 from public.commands where device_id = :'dev_a' and type::text = 'message' and status::text = 'pending'),
            'D3 autre texte, autre taille, autre choix du son, ou console d''avant sans choix du son : acceptés');

-- =============================================================================
-- D4 — Position, relevé et mise à jour : jamais concernés (autres pages)
-- =============================================================================
select t.l29_envoi(:'dev_a', x.type) from (values ('locate'), ('refresh_report'), ('update_app')) x(type) \g /dev/null
select t.l29_envoi(:'dev_a', x.type) from (values ('locate'), ('refresh_report'), ('update_app')) x(type) \g /dev/null
select t.ok((select count(*) = 6 from public.commands
              where device_id = :'dev_a' and type::text in ('locate', 'refresh_report', 'update_app') and status::text = 'pending'),
            'D4 position, relevé et mise à jour demandés deux fois : acceptés comme aujourd''hui');

-- =============================================================================
-- D5 — Un autre téléphone du même enfant n'est pas concerné
-- =============================================================================
select t.l29_envoi(:'dev_b', 'resume') \g /dev/null
select t.l29_envoi(:'dev_b', 'message', '{"message": "Viens dîner", "level": "important", "sound": true}') \g /dev/null
select t.ok((select count(*) = 2 from public.commands where device_id = :'dev_b' and status::text = 'pending'),
            'D5 les mêmes commandes, en attente sur le téléphone A, partent vers le téléphone B');
reset role;

-- =============================================================================
-- D6 — Relevée, échue ou annulée : la même commande repart
-- =============================================================================
select t.act(:'DA', true); set role authenticated;
select public.commands_pull(:'dev_a') \g /dev/null
reset role;
select t.act(:'PD', false); set role authenticated;
select t.ok((select bool_and(status::text = 'delivered') from public.commands where device_id = :'dev_a'),
            'D6 (préparation) le téléphone A a relevé toutes ses commandes');
select t.l29_envoi(:'dev_a', 'resume') as c_r1 \gset
select t.l29_envoi(:'dev_a', 'message', '{"message": "Viens dîner", "level": "important", "sound": true}') \g /dev/null
select t.ok((select status::text = 'pending' from public.commands where id = :'c_r1'),
            'D6 la même commande, déjà relevée par le téléphone : acceptée (« reçue » ne compte pas)');
reset role;
-- Le téléphone est éteint : le temps passe (contexte serveur, sans JWT).
select t.noact();
update public.commands set expires_at = now() - interval '1 second' where id = :'c_r1';
select t.act(:'PD', false); set role authenticated;
select t.l29_envoi(:'dev_a', 'resume') as c_r2 \gset
select t.ok((select status::text = 'pending' from public.commands where id = :'c_r1')
            and (select status::text = 'pending' from public.commands where id = :'c_r2'),
            'D6 la même commande, échue mais pas encore marquée « expirée » : acceptée');
select t.l29_refus(:'dev_a', 'resume', '{}', 'D6 (préparation) la nouvelle attend à son tour : un doublon est refusé');
with annulee as (update public.commands set status = 'cancelled' where id = :'c_r2' and status = 'pending' returning id)
select count(*) as n_annulees from annulee \gset
select t.ok(:n_annulees = 1, 'D6 « Annuler » : une commande encore en attente passe à « annulée »');
select t.l29_envoi(:'dev_a', 'resume') as c_r3 \gset
select t.ok((select status::text = 'pending' from public.commands where id = :'c_r3'), 'D6 la même commande, annulée : acceptée');
reset role;
select t.act(:'DA', true); set role authenticated;
select public.commands_pull(:'dev_a') \g /dev/null
reset role;
select t.act(:'PD', false); set role authenticated;
with annulee as (update public.commands set status = 'cancelled' where id = :'c_r3' and status = 'pending' returning id)
select count(*) as n_annulees2 from annulee \gset
select t.ok(:n_annulees2 = 0 and (select status::text = 'delivered' from public.commands where id = :'c_r3'),
            'D6 « Annuler » arrivé trop tard : le téléphone l''a déjà reçue, rien n''est annulé');
-- Deux fois la même commande dans UNE requête (tableau envoyé à l'API).
select t.errstate(format($q$insert into public.commands (family_id, child_id, device_id, type)
                            values (%1$L, %2$L, %3$L, 'lock_now'), (%1$L, %2$L, %3$L, 'lock_now')$q$, :'fd', :'lea', :'dev_a'),
                  '23505', 'D6 deux commandes identiques dans la même requête : refusées');
reset role;

-- =============================================================================
-- D7 — Un parent d'une autre famille n'apprend rien
-- =============================================================================
-- La fonction n'est PAS « security definer » : la recherche du doublon suit la RLS.
select t.act(:'PD', false); set role authenticated;
select t.l29_envoi(:'dev_a', 'lock_now') \g /dev/null
reset role;
select t.act(:'PX', false); set role authenticated;
select t.errstate(format('select t.l29_envoi(%L, %L)', :'dev_a', 'lock_now'), '42501',
                  'D7 même commande envoyée par un parent d''une autre famille : « accès refusé », jamais « déjà en attente »');
select t.errstate(format($q$insert into public.commands (family_id, child_id, device_id, type) values (%L, %L, %L, 'lock_now')$q$, :'fx', :'cx', :'dev_a'),
                  '42501', 'D7 commande forgée vers le téléphone de Léa : refusée, jamais « déjà en attente »');
reset role;
select t.ok((select not p.prosecdef from pg_proc p where p.oid = 'app.commands_before_insert()'::regprocedure)
            and not has_function_privilege('anon', 'app.commands_before_insert()', 'execute')
            and (select count(*) = 1 from pg_trigger where tgrelid = 'public.commands'::regclass and tgname = 'trg_commands_before_insert'),
            'D7 fonction sans « security definer », non exécutable par un anonyme, un seul déclencheur');

-- =============================================================================
-- D8 — Choix du son : vrai ou faux, commande « message » seulement
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
select t.errstate(format('select t.l29_envoi(%L, %L, %L)', :'dev_b', 'message', '{"message": "x", "sound": "true"}'),
                  '22023', 'D8 son donné en texte : refusé');
select t.errstate(format('select t.l29_envoi(%L, %L, %L)', :'dev_b', 'message', '{"message": "x", "sound": 1}'),
                  '22023', 'D8 son donné en nombre : refusé');
select t.errstate(format('select t.l29_envoi(%L, %L, %L)', :'dev_b', 'message', '{"message": "x", "sound": null}'),
                  '22023', 'D8 son vide (null) : refusé');
select t.errstate(format('select t.l29_envoi(%L, %L, %L)', :'dev_b', 'ring', '{"sound": true}'),
                  '22023', 'D8 choix du son hors d''un message : refusé');
select t.l29_envoi(:'dev_b', 'message', '{"message": "Bonne nuit", "level": "normal", "sound": false}') as m_sans \gset
select t.ok((select payload = '{"message": "Bonne nuit", "level": "normal", "sound": false}'::jsonb
               and expires_at between now() + interval '119 minutes' and now() + interval '121 minutes'
             from public.commands where id = :'m_sans'),
            'D8 « En petit », « Sans son » : accepté et gardé tel quel, 2 heures pour être reçu');
reset role;

-- =============================================================================
-- D9 — Deux envois AU MÊME MOMENT (double appui, deux parents) : un seul passe
-- =============================================================================
-- Une autre connexion envoie « Faire sonner » au téléphone B et garde sa transaction
-- ouverte. Sans verrou, l'envoi simultané ne verrait pas la première et passerait aussi.
\setenv PGHOST :HOST
\setenv PGPORT :PORT
\setenv PGUSER :USER
\setenv PGDATABASE :DBNAME
\setenv L29_PD :PD
\setenv L29_FD :fd
\setenv L29_LEA :lea
\setenv L29_DEV :dev_b
\! (psql -X -q -c "select t.act('$L29_PD', false), set_config('t.l29_family', '$L29_FD', false), set_config('t.l29_child', '$L29_LEA', false)" -c 'set role authenticated' -c 'begin' -c "select t.l29_envoi('$L29_DEV', 'ring')" -c 'select pg_sleep(2)' -c 'commit' >/dev/null 2>&1 &)
do $$ begin
  for i in 1..50 loop
    exit when exists (select 1 from pg_locks where locktype = 'advisory' and granted and pid <> pg_backend_pid());
    perform pg_sleep(0.1);
  end loop;
end $$;
select t.ok(exists (select 1 from pg_locks where locktype = 'advisory' and granted and pid <> pg_backend_pid())
            and not exists (select 1 from public.commands where device_id = :'dev_b' and type::text = 'ring'),
            'D9 mise en place : une autre connexion envoie « Faire sonner » au téléphone B, pas encore enregistré');
select t.act(:'PD', false); set role authenticated;
set statement_timeout = '1s';
select t.l29_envoi(:'dev_a', 'ring') \g /dev/null
select t.ok(true, 'D9 le téléphone A n''attend pas l''envoi en cours vers le téléphone B (un verrou par téléphone)');
set statement_timeout = '20s';
select t.l29_refus(:'dev_b', 'ring', '{}', 'D9 même commande au même moment : la seconde attend la première, puis est refusée');
reset statement_timeout;
select t.ok((select count(*) = 1 from public.commands where device_id = :'dev_b' and type::text = 'ring'),
            'D9 une seule sonnerie enregistrée');
reset role;

-- =============================================================================
-- D10 — public.server_now() : l'heure du serveur, rien d'autre
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
select t.ok(abs(extract(epoch from (public.server_now() - clock_timestamp()))) < 5,
            'D10 un parent connecté lit l''heure du serveur');
reset role;
select t.noact(); set role anon;
select t.errstate('select public.server_now()', '42501', 'D10 un visiteur non connecté ne peut pas l''appeler');
reset role;
select t.ok((select p.provolatile = 's' and not p.prosecdef and p.prorettype = 'timestamptz'::regtype and not p.proretset
             from pg_proc p where p.oid = 'public.server_now()'::regprocedure),
            'D10 lecture seule (« stable »), sans « security definer », une seule heure renvoyée');

-- =============================================================================
-- Nettoyage : tout ce que ce fichier a créé (convention de run.sh).
-- =============================================================================
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.commands,app.device_endings}'
select t.noact();
delete from public.families where id in (:'fd', :'fx');
delete from app.device_endings where device_id in (:'dev_a', :'dev_b', :'dev_x');
delete from auth.users where id in (:'PD', :'PX', :'DA', :'DB', :'DX');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'PD', :'PX', :'DA', :'DB', :'DX', :'fd', :'fx', :'lea', :'cx',
                         :'dev_a', :'dev_b', :'dev_x']::uuid[]) \gset
select t.ok(:'restes' = '',
            'L29 nettoyage : plus aucune ligne des tables écrites par le fichier ne référence ses familles, enfants, appareils et comptes'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
