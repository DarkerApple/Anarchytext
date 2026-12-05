-- Overdub parties: a room for dubbing a scene together online. The host
-- casts the characters; everyone records their lines on their own device at
-- the same time; then everyone watches the premiere and votes for the best
-- voice. Recordings go person to person over the room's private channel and
-- are never stored. The database only knows who's in which room.
create table public.dub_rooms (
  id uuid primary key default gen_random_uuid(),
  host_id uuid references public.profiles(id) on delete set null,
  name text not null check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create table public.dub_members (
  room_id uuid not null references public.dub_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index dub_members_user on public.dub_members (user_id);
alter table public.dub_rooms enable row level security;
alter table public.dub_members enable row level security;
revoke all on public.dub_rooms, public.dub_members from anon, authenticated;
grant select on public.dub_rooms, public.dub_members to authenticated;
create policy "people see dub rooms" on public.dub_rooms for select to authenticated using (true);
create policy "people see who's in a dub room" on public.dub_members for select to authenticated using (true);

create or replace function public.create_dub(p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  nm text := left(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), 60);
  rid uuid;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if nm = '' then raise exception 'Give the room a name'; end if;
  if (select count(*) from public.dub_rooms where host_id = me and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'You’ve opened a lot of rooms. Try again in a bit.';
  end if;
  insert into public.dub_rooms (host_id, name) values (me, nm) returning id into rid;
  insert into public.dub_members (room_id, user_id) values (rid, me);
  return rid;
end $$;

create or replace function public.join_dub(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if not exists (select 1 from public.dub_rooms where id = p_room and ended_at is null) then raise exception 'This room has closed'; end if;
  if (select count(*) from public.dub_members where room_id = p_room) >= 8
     and not exists (select 1 from public.dub_members where room_id = p_room and user_id = me) then
    raise exception 'This room is full';
  end if;
  insert into public.dub_members (room_id, user_id) values (p_room, me) on conflict do nothing;
end $$;

create or replace function public.leave_dub(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then return; end if;
  delete from public.dub_members where room_id = p_room and user_id = me;
  if not exists (select 1 from public.dub_members where room_id = p_room) then
    update public.dub_rooms set ended_at = now() where id = p_room and ended_at is null;
  elsif (select host_id from public.dub_rooms where id = p_room) = me then
    update public.dub_rooms set host_id = (select user_id from public.dub_members where room_id = p_room order by joined_at limit 1) where id = p_room;
  end if;
end $$;

revoke all on function public.create_dub(text), public.join_dub(uuid), public.leave_dub(uuid) from public, anon;
grant execute on function public.create_dub(text), public.join_dub(uuid), public.leave_dub(uuid) to authenticated;

-- Rooms now include dub rooms ("dub:<id>").
create or replace function public.in_room(p_room text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  k text := split_part(p_room, ':', 1);
  rid uuid;
begin
  if me is null then return false; end if;
  begin rid := split_part(p_room, ':', 2)::uuid; exception when others then return false; end;
  if k = 'chat' then return exists (select 1 from public.chat_members m where m.room_id = rid and m.user_id = me);
  elsif k = 'game' then return exists (select 1 from public.game_players p where p.room_id = rid and p.user_id = me);
  elsif k = 'party' then return exists (select 1 from public.party_members m where m.party_id = rid and m.user_id = me);
  elsif k = 'surf' then return exists (select 1 from public.surf_members m where m.room_id = rid and m.user_id = me);
  elsif k = 'table' then return exists (select 1 from public.game_table_members m where m.table_id = rid and m.user_id = me);
  elsif k = 'dub' then return exists (select 1 from public.dub_members m where m.room_id = rid and m.user_id = me);
  end if;
  return false;
end $$;

-- The party's private channel ("dub:<id>"): only people in the room.
create policy "people in a dub room can listen in its channel" on realtime.messages for select to authenticated
  using (realtime.messages.extension in ('broadcast', 'presence')
         and (select realtime.topic()) like 'dubroom:%'
         and public.in_room('dub:' || substr((select realtime.topic()), 9)));
create policy "people in a dub room can talk in its channel" on realtime.messages for insert to authenticated
  with check (realtime.messages.extension in ('broadcast', 'presence')
              and (select realtime.topic()) like 'dubroom:%'
              and public.in_room('dub:' || substr((select realtime.topic()), 9)));
