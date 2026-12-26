-- =============================================================================
-- Réponses plus précises aux demandes de l'enfant (idée 3).
--
-- Avant : « Approuver » accordait exactement les minutes demandées, et un site ou une
-- application débloqués l'étaient POUR TOUJOURS. La console faisait trois écritures à la
-- suite (décision, effet, remise en attente si l'effet échouait) : une coupure au mauvais
-- moment laissait une demande « acceptée » sans effet.
--
-- 1. public.time_grants porte aussi les accords « pour aujourd'hui seulement » :
--    allow_package (application) ou allow_domain (site), sans minutes. Le téléphone les
--    applique comme les bonus : ceux créés depuis minuit, heure du téléphone. Une version
--    plus ancienne de l'application n'y voit qu'un bonus de 0 minute : rien ne s'ouvre.
-- 2. public.requests.answer : ce que le parent a accordé (minutes, aujourd'hui seulement),
--    pour l'historique. La raison va dans parent_note, qui existait déjà.
-- 3. public.request_answer : décision + effet + message à l'enfant en UNE transaction.
-- 4. Bloquer ensuite l'application ou le site retire l'accord du jour qui le couvre.
--
-- SECURITY INVOKER : toutes les écritures passent par la RLS du parent appelant. Un compte
-- enfant ne peut ni trancher, ni s'accorder quoi que ce soit (0008, 0032).
-- ADDITIF, ré-exécutable.
-- =============================================================================

alter table public.time_grants add column if not exists allow_package text;
alter table public.time_grants add column if not exists allow_domain  text;
alter table public.requests    add column if not exists answer        jsonb;

alter table public.time_grants drop constraint if exists time_grants_allow_check;
alter table public.time_grants add constraint time_grants_allow_check check (
  num_nonnulls(allow_package, allow_domain) = 0
  or (num_nonnulls(allow_package, allow_domain) = 1 and bonus_minutes = 0 and scope_package is null
      and (allow_package is null or char_length(allow_package) between 1 and 255)
      and (allow_domain is null or (char_length(allow_domain) between 1 and 253
                                    and allow_domain !~ '[[:space:]/]' and allow_domain = lower(allow_domain)))));

comment on column public.time_grants.allow_package is
  'Application autorisée pour la journée seulement (bonus_minutes = 0).';
comment on column public.time_grants.allow_domain is
  'Site autorisé pour la journée seulement, sous-domaines compris (bonus_minutes = 0).';
comment on column public.requests.answer is
  'Ce que le parent a accordé : { "minutes": n } et/ou { "today": true }. Écrit par request_answer.';

-- --- Bloquer retire l'accord du jour --------------------------------------------------
create or replace function app.trg_block_ends_today_allow()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.action::text <> 'block' then return null; end if;
  if tg_table_name = 'app_rules' then
    if new.target_type::text = 'package' then
      delete from public.time_grants g where g.child_id = new.child_id and g.allow_package = new.target_value;
    end if;
  else
    delete from public.time_grants g
     where g.child_id = new.child_id
       and (g.allow_domain = new.domain
            or right(g.allow_domain, char_length(new.domain) + 1) = '.' || new.domain
            or right(new.domain, char_length(g.allow_domain) + 1) = '.' || g.allow_domain);
  end if;
  return null;
end;
$$;
revoke execute on function app.trg_block_ends_today_allow() from public, anon, authenticated;

create or replace trigger trg_block_ends_today_allow
  after insert or update on public.app_rules
  for each row execute function app.trg_block_ends_today_allow();
create or replace trigger trg_block_ends_today_allow
  after insert or update on public.filter_rules
  for each row execute function app.trg_block_ends_today_allow();

-- --- Répondre à une demande -----------------------------------------------------------
-- Renvoie { "decided": false } si la demande n'est plus en attente (rien n'est modifié),
-- sinon { "decided": true, "told": <message déposé pour l'enfant> }.
create or replace function public.request_answer(
  p_request uuid,
  p_approve boolean,
  p_minutes integer default null,           -- minutes accordées (sinon : celles demandées)
  p_today   boolean default false,          -- application ou site : aujourd'hui seulement
  p_note    text    default null,           -- raison donnée à l'enfant
  p_message text    default null,           -- phrase complète montrée à l'enfant
  p_day     date    default null,           -- jour LOCAL du parent
  p_unblock uuid[]  default '{}'            -- règles « Bloquer » d'un site à retirer d'abord
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  r         public.requests;
  v_note    text := nullif(btrim(p_note), '');
  v_text    text := nullif(btrim(p_message), '');
  v_minutes integer;
  v_target  text;
  v_answer  jsonb;
  v_device  uuid;
  v_told    boolean := false;
begin
  if p_approve is null then
    raise exception 'invalid_answer' using errcode = '22023';
  end if;
  if char_length(v_note) > 200 or char_length(v_text) > 500 then
    raise exception 'answer_too_long' using errcode = '22023';
  end if;

  select * into r from public.requests q where q.id = p_request for update;
  if not found or r.status::text <> 'pending' then
    return jsonb_build_object('decided', false);
  end if;
  if not app.is_parent_of(r.family_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if p_approve then
    if r.kind::text in ('extra_time', 'reward') then
      v_minutes := coalesce(p_minutes,
        case when r.payload ->> 'minutes' ~ '^[0-9]{1,4}$' then (r.payload ->> 'minutes')::integer end);
      if v_minutes is null or v_minutes not between 1 and 600 then
        raise exception 'invalid_minutes' using errcode = '22023';
      end if;
      insert into public.time_grants (family_id, child_id, bonus_minutes, grant_date, scope_package, source, request_id, granted_by)
      values (r.family_id, r.child_id, v_minutes,
              case when p_day between current_date - 1 and current_date + 1 then p_day else current_date end,
              case when r.payload ->> 'scope' = 'app' then nullif(r.payload ->> 'package_name', '') end,
              case when r.kind::text = 'reward' then 'reward' else 'request' end::app.grant_source, r.id, auth.uid());
      v_answer := jsonb_build_object('minutes', v_minutes);

    elsif r.kind::text = 'unblock_app' and r.payload ->> 'reason' = 'new_app' then
      -- Nouvelle application validée : la demande acceptée suffit (elle reste soumise aux limites).
      v_answer := '{}'::jsonb;

    elsif r.kind::text = 'unblock_app' then
      v_target := nullif(r.payload ->> 'package_name', '');
      if v_target is null then raise exception 'invalid_request' using errcode = '22023'; end if;
      if p_today then
        insert into public.time_grants (family_id, child_id, bonus_minutes, source, request_id, granted_by, allow_package)
        values (r.family_id, r.child_id, 0, 'request', r.id, auth.uid(), v_target);
      else
        insert into public.app_rules (family_id, child_id, target_type, target_value, action, daily_limit_minutes)
        values (r.family_id, r.child_id, 'package', v_target, 'allow', null)
        on conflict (child_id, target_type, target_value)
          do update set action = excluded.action, daily_limit_minutes = null;
      end if;
      v_answer := case when p_today then '{"today": true}'::jsonb else '{}'::jsonb end;

    elsif r.kind::text = 'browse' then
      v_target := rtrim(lower(btrim(coalesce(r.payload ->> 'domain', ''))), '.');
      -- « www.exemple.fr » vaut pour tout le site (même règle que l'application).
      if v_target ~ '^www\.[^.]+\.' then v_target := substr(v_target, 5); end if;
      if v_target !~ '^[a-z0-9_-]+(\.[a-z0-9_-]+)+$' then
        raise exception 'invalid_request' using errcode = '22023';
      end if;
      if p_today then
        insert into public.time_grants (family_id, child_id, bonus_minutes, source, request_id, granted_by, allow_domain)
        values (r.family_id, r.child_id, 0, 'request', r.id, auth.uid(), v_target);
      else
        delete from public.filter_rules f
         where f.id = any (coalesce(p_unblock, '{}')) and f.child_id = r.child_id and f.action::text = 'block';
        insert into public.filter_rules (family_id, child_id, domain, action, note)
        values (r.family_id, r.child_id, v_target, 'allow', 'ask_to_browse')
        on conflict (child_id, domain) do update set action = excluded.action, note = excluded.note;
      end if;
      v_answer := case when p_today then '{"today": true}'::jsonb else '{}'::jsonb end;
    end if;
  end if;

  update public.requests q
     set status = case when p_approve then 'approved' else 'denied' end::app.request_status,
         decided_by = auth.uid(), decided_at = now(), parent_note = v_note, answer = v_answer
   where q.id = r.id;

  -- La réponse est dite à l'enfant, dans une commande « message » (notification et onglet
  -- « Messages ») : sur l'appareil qui a demandé, sinon le dernier vu. Un message qui ne
  -- peut pas partir n'annule jamais la décision.
  if v_text is not null then
    select d.id into v_device from public.devices d
     where d.child_id = r.child_id and d.family_id = r.family_id and d.revoked_at is null
     order by (d.id = r.device_id) desc nulls last, d.last_seen_at desc nulls last limit 1;
    if v_device is not null then
      begin
        insert into public.commands (family_id, child_id, device_id, type, payload)
        values (r.family_id, r.child_id, v_device, 'message',
                jsonb_build_object('message', v_text, 'level', 'normal', 'sound', false));
        v_told := true;
      exception when others then
        v_told := false;
      end;
    end if;
  end if;
  return jsonb_build_object('decided', true, 'told', v_told);
end;
$$;
revoke execute on function public.request_answer(uuid, boolean, integer, boolean, text, text, date, uuid[]) from public, anon;
grant  execute on function public.request_answer(uuid, boolean, integer, boolean, text, text, date, uuid[]) to authenticated;
comment on function public.request_answer(uuid, boolean, integer, boolean, text, text, date, uuid[]) is
  'Réponse d''un parent à une demande de l''enfant : décision, effet et message, en une transaction.';

-- --- Retirer un accord donné pour la journée ------------------------------------------
create or replace function public.request_withdraw_today(p_request uuid)
returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  n integer;
begin
  delete from public.time_grants g
   where g.request_id = p_request and num_nonnulls(g.allow_package, g.allow_domain) = 1
     and app.is_parent_of(g.family_id);
  get diagnostics n = row_count;
  if n > 0 then
    update public.requests q set answer = '{"today": true, "withdrawn": true}'::jsonb where q.id = p_request;
  end if;
  return n > 0;
end;
$$;
revoke execute on function public.request_withdraw_today(uuid) from public, anon;
grant  execute on function public.request_withdraw_today(uuid) to authenticated;
