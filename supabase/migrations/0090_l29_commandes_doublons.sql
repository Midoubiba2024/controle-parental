-- =============================================================================
-- LOT 29 (1/2) — Commandes immédiates : un doublon encore en attente est refusé,
-- et choix du son d'un message.
--
--   app.commands_before_insert (remplace le corps de 0066, dont chaque règle est
--   gardée telle quelle) :
--     * DOUBLON : le téléphone relève ses commandes toutes les ~15 s, et un téléphone
--       éteint les garde en attente (« Pause » 2 h, « Reprendre » 7 jours). Des appuis
--       répétés s'empilaient donc, puis s'exécutaient tous d'un coup. Une commande est
--       refusée si elle est IDENTIQUE (même téléphone, même type, même charge utile) à
--       la DERNIÈRE de son groupe, encore « envoyée » et non échue. Groupes :
--         - pause, resume, lock_now ;
--         - ring, ring_stop ;
--         - message : ici TOUT message identique encore en attente compte.
--       « Reprendre », « Pause », « Reprendre » reste accepté : le téléphone ne doit
--       jamais finir en pause contre le dernier ordre du parent. Une commande déjà
--       relevée (« reçue »), échue ou annulée ne compte pas.
--       Jamais concernés : locate, refresh_report, update_app (autres pages).
--       Erreur : command_already_pending (SQLSTATE 23505). La console d'avant ce lot
--       affiche alors son message habituel pour 23505.
--     * SON : payload.sound, vrai ou faux, commande « message » seulement. Absent
--       (console d'avant) : comportement inchangé.
--
--   La fonction reste SANS « security definer » : elle cherche le doublon avec les
--   droits de l'appelant (RLS). Sinon l'erreur dirait à un parent d'une AUTRE famille
--   qu'une commande attend sur ce téléphone.
--
-- ADDITIF et IDEMPOTENT. Dépend de 0065 (valeur ring_stop) et 0066. Le déclencheur
-- trg_commands_before_insert (0035, 0066) n'est pas recréé : il suit la fonction.
-- =============================================================================

create or replace function app.commands_before_insert()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_minutes integer;
  v_doublon boolean;
begin
  if new.payload is null or jsonb_typeof(new.payload) <> 'object' then
    raise exception 'commande : charge utile invalide' using errcode = '22023';
  end if;

  if new.payload ? 'duration_minutes' then
    if new.type::text <> 'pause'
       or jsonb_typeof(new.payload -> 'duration_minutes') <> 'number'
       or (new.payload ->> 'duration_minutes') !~ '^[0-9]{1,4}$'
       or (new.payload ->> 'duration_minutes')::integer not between 1 and 1440 then
      raise exception 'commande : durée de pause invalide (1 à 1440 minutes, type pause)'
        using errcode = '22023';
    end if;
    v_minutes := (new.payload ->> 'duration_minutes')::integer;
  end if;

  if new.payload ? 'message'
     and (jsonb_typeof(new.payload -> 'message') <> 'string'
          or char_length(new.payload ->> 'message') > 500) then
    raise exception 'commande : message invalide (500 caractères au plus)' using errcode = '22023';
  end if;

  -- LOT 19 : niveau d'un message (Normal = notification ; Important = plein écran + son).
  if new.payload ? 'level'
     and (new.type::text <> 'message'
          or jsonb_typeof(new.payload -> 'level') <> 'string'
          or (new.payload ->> 'level') not in ('normal', 'important')) then
    raise exception 'commande : niveau invalide (normal ou important, commande message)'
      using errcode = '22023';
  end if;

  -- LOT 29 : choix du son d'un message (vrai ou faux ; absent = comportement d'avant).
  if new.payload ? 'sound'
     and (new.type::text <> 'message'
          or jsonb_typeof(new.payload -> 'sound') <> 'boolean') then
    raise exception 'commande : son invalide (vrai ou faux, commande message)'
      using errcode = '22023';
  end if;

  new.expires_at := now() + case
    when new.type::text = 'resume' then interval '7 days'
    when new.type::text = 'pause' and v_minutes is not null then make_interval(mins => v_minutes)
    when new.type::text in ('pause', 'message') then interval '2 hours'
    when new.type::text = 'lock_now' then interval '15 minutes'
    -- LOT 19 : arrêter une sonnerie (60 s au plus) n'a plus de sens au-delà.
    when new.type::text = 'ring_stop' then interval '2 minutes'
    else interval '10 minutes'
  end;
  -- LOT 29 : la même commande attend déjà le téléphone → refusée (cf. en-tête).
  if new.type::text in ('lock_now', 'pause', 'resume', 'ring', 'ring_stop', 'message') then
    -- Deux envois au même moment vers ce téléphone passent l'un après l'autre. Verrou pris
    -- dans une instruction SÉPARÉE : la recherche qui suit voit ce que l'autre vient d'écrire.
    perform pg_advisory_xact_lock(hashtextextended('cp.commands:' || new.device_id::text, 0));
    if new.type::text = 'message' then
      v_doublon := exists (
        select 1 from public.commands c
         where c.device_id = new.device_id and c.type::text = 'message'
           and c.status::text = 'pending' and c.expires_at > now()
           and c.payload = new.payload);
    else
      -- Seule la DERNIÈRE commande du groupe compte (même ordre que commands_pull).
      select c.type = new.type and c.payload = new.payload
             and c.status::text = 'pending' and c.expires_at > now()
        into v_doublon
        from public.commands c
       where c.device_id = new.device_id
         and c.type::text = any (case when new.type::text in ('ring', 'ring_stop')
                                      then array['ring', 'ring_stop']
                                      else array['pause', 'resume', 'lock_now'] end)
       order by c.created_at desc, c.id desc
       limit 1;
    end if;
    if v_doublon then
      raise exception 'command_already_pending' using errcode = '23505';
    end if;
  end if;

  -- Une commande naît toujours « envoyée », sans résultat.
  new.status := 'pending';
  new.result_code := null;
  new.delivered_at := null;
  new.acked_at := null;
  return new;
end;
$$;
revoke execute on function app.commands_before_insert() from public, anon;
