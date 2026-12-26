-- =============================================================================
-- Idées 7 et 9 : « À table ! » (une pause pour tous les enfants) et coucher gardé
-- pendant les vacances.
--
-- 1. public.family_pause / family_resume : une commande par appareil actif de la famille,
--    dans UNE transaction. Droits de l'appelant (RLS de commands) : rien de plus que ce
--    qu'un parent peut déjà faire appareil par appareil. L'enfant est prévenu comme pour
--    toute pause : écran de pause avec le message, SOS et 112 toujours accessibles.
-- 2. access_policies.vacation_keep_bedtime : pendant le mode vacances, les plannings de
--    coucher restent (vrai par défaut) ; école et autres plages sont suspendues.
-- ADDITIF, ré-exécutable.
-- =============================================================================

alter table public.access_policies add column if not exists vacation_keep_bedtime boolean not null default true;
comment on column public.access_policies.vacation_keep_bedtime is
  'Mode vacances : les plannings « coucher » restent en vigueur (sinon : tous suspendus).';

create or replace function app.family_command(p_family uuid, p_type text, p_payload jsonb, p_message jsonb)
returns integer
language plpgsql volatile set search_path = ''
as $$
declare
  d record;
  n integer := 0;
begin
  if p_family is null or not app.is_parent_of(p_family) then
    raise exception 'pause familiale : réservée aux parents de la famille' using errcode = '42501';
  end if;
  for d in select v.id, v.child_id from public.devices v
            where v.family_id = p_family and v.revoked_at is null order by v.id
  loop
    -- Un ordre que l'appareil n'a pas encore reçu est remplacé : la durée part de CET appui.
    update public.commands c set status = 'cancelled'
     where c.device_id = d.id and c.type::text in ('pause', 'resume') and c.status::text = 'pending';
    -- clock_timestamp() : la pause reste AVANT son message (même transaction, même now()).
    insert into public.commands (family_id, child_id, device_id, type, payload, created_at)
    values (p_family, d.child_id, d.id, p_type::app.command_type, p_payload, clock_timestamp());
    if p_message is not null then
      begin
        insert into public.commands (family_id, child_id, device_id, type, payload, created_at)
        values (p_family, d.child_id, d.id, 'message', p_message, clock_timestamp());
      exception when unique_violation then null;   -- le même message attend déjà cet appareil
      end;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function app.family_command(uuid, text, jsonb, jsonb) from public, anon;
grant  execute on function app.family_command(uuid, text, jsonb, jsonb) to authenticated;

create or replace function public.family_pause(p_family uuid, p_minutes integer, p_message text default null)
returns integer
language sql volatile set search_path = ''
as $$
  select app.family_command(p_family, 'pause', jsonb_build_object('duration_minutes', p_minutes),
    case when btrim(coalesce(p_message, '')) = '' then null
         else jsonb_build_object('message', btrim(p_message), 'level', 'important', 'sound', true) end);
$$;
create or replace function public.family_resume(p_family uuid)
returns integer
language sql volatile set search_path = ''
as $$ select app.family_command(p_family, 'resume', '{}'::jsonb, null); $$;

revoke execute on function public.family_pause(uuid, integer, text) from public, anon;
grant  execute on function public.family_pause(uuid, integer, text) to authenticated;
revoke execute on function public.family_resume(uuid) from public, anon;
grant  execute on function public.family_resume(uuid) to authenticated;
comment on function public.family_pause(uuid, integer, text) is
  '« À table ! » : pause minutée (et message) sur tous les appareils actifs de la famille.';
