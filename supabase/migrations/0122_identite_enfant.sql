-- AP-3 A. Les seuils des appels et des relais SOS ne changent pas.
create or replace function app.legal_version() returns text
language sql immutable set search_path = ''
as $$ select '2027-01-02'::text; $$;

-- Une seule copie privée, sans URL ni historique. Les RPC vérifient le rôle
-- et l'appairage à chaque lecture/écriture. Aucun accès direct, même en famille.
create table if not exists app.child_identity (
  child_id uuid primary key references public.children(id) on delete cascade,
  color text not null check (color in ('AMANA','PRINCESS','OCEAN','FOREST','STARRY_NIGHT')),
  avatar text not null check (avatar in ('UNICORN','DOLPHIN','FOX','MOON')),
  jpeg bytea check (octet_length(jpeg) between 32 and 196608),
  revision uuid not null default gen_random_uuid()
);
alter table app.child_identity enable row level security;
revoke all on app.child_identity from public, anon, authenticated;

create or replace function app.init_child_identity(p_child uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.children;
begin
  select * into strict c from public.children where id=p_child;
  -- Sérialiser deux inscriptions simultanées, distribuer les cinq couleurs
  -- avant de réutiliser celle qui est la moins représentée.
  perform pg_advisory_xact_lock(hashtextextended(c.family_id::text, 122));
  insert into app.child_identity(child_id,color,avatar)
    select c.id, p.color, case when c.age_profile='young_child' then 'UNICORN' else 'DOLPHIN' end
    from unnest(array['AMANA','PRINCESS','OCEAN','FOREST','STARRY_NIGHT']) with ordinality p(color,n)
    left join (select i.color from app.child_identity i join public.children ch on ch.id=i.child_id
               where ch.family_id=c.family_id) used on used.color=p.color
    group by p.color,p.n order by count(used.color),p.n limit 1
    on conflict do nothing;
end $$;
revoke execute on function app.init_child_identity(uuid) from public, anon, authenticated;
create or replace function app.new_child_identity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.init_child_identity(new.id);
  return new;
end $$;
revoke execute on function app.new_child_identity() from public, anon, authenticated;
create or replace trigger init_identity after insert on public.children
  for each row execute function app.new_child_identity();
select app.init_child_identity(c.id) from public.children c
 where not exists (select from app.child_identity i where i.child_id=c.id)
 order by c.family_id,c.created_at,c.id;

-- JPEG séquentiel issu des deux encodeurs. Refuser les segments annexes
-- (EXIF, XMP, commentaires, vignettes), tout octet après la fin et les
-- dimensions autres que 320 × 320. Les index get_byte commencent à zéro.
create or replace function app.profile_jpeg(b bytea) returns boolean
language plpgsql immutable strict set search_path = '' as $$
declare i int:=2; m int; n int; frame boolean:=false;
begin
  if octet_length(b) not between 32 and 196608 or substring(b,1,2)<>decode('ffd8','hex')
     or substring(b,octet_length(b)-1)<>decode('ffd9','hex') then return false; end if;
  while i+4 < octet_length(b) loop
    if get_byte(b,i)<>255 then return false; end if;
    m:=get_byte(b,i+1);
    n:=get_byte(b,i+2)*256+get_byte(b,i+3);
    if n<2 or i+n+2>=octet_length(b) then return false; end if;
    if m=224 then
      if i<>2 or n<>16 or substring(b,i+5,5)<>decode('4a46494600','hex')
         or substring(b,i+17,2)<>decode('0000','hex') then return false; end if;
    elsif m=192 then
      if frame or n<>17 or substring(b,i+5,6)<>decode('080140014003','hex') then return false; end if;
      frame:=true;
    elsif m=218 then
      return frame and n=12 and i+n+4<octet_length(b)
        and encode(substring(b,i+n+3,octet_length(b)-i-n-4),'hex') !~ '^(..)*ff(?!00|d[0-7])';
    elsif m not in (196,219,221) then return false;
    end if;
    i:=i+n+2;
  end loop;
  return false;
end $$;
revoke execute on function app.profile_jpeg(bytea) from public, anon, authenticated;

-- Une lecture ne fait aucune écriture. Une modification ne touche que les
-- champs fournis. Le verrou de ligne ordonne les choix de tous les appareils.
create or replace function public.child_identity(p_child uuid, p_color text default null,
  p_avatar text default null, p_jpeg_base64 text default null, p_remove boolean default false,
  p_known uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r app.child_identity; b bytea;
begin
  if not exists (select from public.children c where c.id=p_child and
      (app.is_parent_of(c.family_id) or c.id=app.current_child_id())) then
    raise insufficient_privilege;
  end if;
  if p_jpeg_base64 is not null then
    if p_remove or octet_length(p_jpeg_base64)>262144 then raise invalid_parameter_value; end if;
    b:=decode(p_jpeg_base64,'base64');
    if not app.profile_jpeg(b) then raise invalid_parameter_value; end if;
  end if;
  if p_color is not null or p_avatar is not null or b is not null or p_remove then
    update app.child_identity set color=coalesce(p_color,color), avatar=coalesce(p_avatar,avatar),
      jpeg=case when p_remove then null else coalesce(b,jpeg) end, revision=gen_random_uuid()
      where child_id=p_child returning * into strict r;
  else
    select * into strict r from app.child_identity where child_id=p_child;
    if r.revision=p_known then return jsonb_build_object('unchanged',true); end if;
  end if;
  return jsonb_build_object('child_id',r.child_id,'color',r.color,'avatar',r.avatar,
     'jpeg_base64',replace(encode(r.jpeg,'base64'),chr(10),''),'revision',r.revision);
end $$;
revoke execute on function public.child_identity(uuid,text,text,text,boolean,uuid) from public, anon;
grant execute on function public.child_identity(uuid,text,text,text,boolean,uuid) to authenticated;

-- 0061 : lecture seule via la branche sans modification de la RPC contrôlée.
create or replace function app.export_identity(p_child uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select public.child_identity(p_child) - 'revision' - 'child_id';
$$;
revoke execute on function app.export_identity(uuid) from public, anon;
grant execute on function app.export_identity(uuid) to authenticated;
insert into app.rgpd_export_parts(key,fn,note) values
 ('identity','app.export_identity','Couleur, dessin et photo de profil privée en base64')
on conflict (key) do update set fn=excluded.fn,note=excluded.note;
