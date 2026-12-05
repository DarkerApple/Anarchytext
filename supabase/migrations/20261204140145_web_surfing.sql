-- Web Surfing: people take turns driving a shared browser for a set time.
-- The driver opens pages (surf_go); everyone in the room sees the same page.
-- Turns go round in the order people joined, skipping anyone who's away.

create table public.surf_rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  host_id uuid references public.profiles(id) on delete set null,
  driver_id uuid references public.profiles(id) on delete set null,
  turn_secs integer not null default 180 check (turn_secs in (60, 120, 180, 300, 600)),
  turn_ends_at timestamptz,
  page_url text check (page_url is null or char_length(page_url) <= 2000),
  page_title text,
  page_at timestamptz,
  page_by uuid references public.profiles(id) on delete set null,
  listed boolean not null default true,
  max_people integer not null default 20 check (max_people between 2 and 50),
  kicked uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create index surf_rooms_live on public.surf_rooms (created_at desc) where ended_at is null;

create table public.surf_members (
  room_id uuid not null references public.surf_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index surf_members_user on public.surf_members (user_id);

create table public.surf_visits (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.surf_rooms(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  url text not null check (char_length(url) <= 2000),
  title text,
  at timestamptz not null default now()
);
create index surf_visits_room on public.surf_visits (room_id, at desc);

create table public.surf_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.surf_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index surf_messages_room on public.surf_messages (room_id, created_at);
create index surf_messages_user on public.surf_messages (user_id, created_at);

-- Pages fetched for rooms (by the surf-page function), kept a little while.
create table public.surf_cache (
  url text primary key,
  final_url text,
  title text,
  html text,
  fetched_at timestamptz not null default now()
);

alter table public.surf_rooms enable row level security;
alter table public.surf_members enable row level security;
alter table public.surf_visits enable row level security;
alter table public.surf_messages enable row level security;
alter table public.surf_cache enable row level security;
revoke all on public.surf_rooms, public.surf_members, public.surf_visits, public.surf_messages, public.surf_cache from anon, authenticated;
grant select on public.surf_rooms, public.surf_members, public.surf_visits to anon, authenticated;
grant select, delete on public.surf_messages to authenticated;

create policy "anyone sees surf rooms" on public.surf_rooms for select using (true);
create policy "anyone sees who is surfing" on public.surf_members for select using (true);
create policy "anyone sees where a room went" on public.surf_visits for select using (true);
create policy "members read their room's chat" on public.surf_messages for select to authenticated
  using (exists (select 1 from public.surf_members sm where sm.room_id = surf_messages.room_id and sm.user_id = (select auth.uid())));
create policy "authors and the host delete messages" on public.surf_messages for delete to authenticated
  using (user_id = (select auth.uid())
         or exists (select 1 from public.surf_rooms sr where sr.id = surf_messages.room_id and sr.host_id = (select auth.uid())));

-- ------------------------------------------------------------------ internals
create or replace function public.surf_online(p_room uuid, p_user uuid, p_within interval default interval '45 seconds')
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.surf_members sm where sm.room_id = p_room and sm.user_id = p_user and sm.last_seen > now() - p_within)
$$;

-- Hand the wheel to the next person (in the order people joined, after the
-- current driver), skipping anyone who's away.
create or replace function public.surf_next_driver(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.surf_rooms;
  cur_joined timestamptz;
  nxt uuid;
begin
  select * into r from public.surf_rooms where id = p_room for update;
  if r.id is null or r.ended_at is not null then return; end if;
  select sm.joined_at into cur_joined from public.surf_members sm where sm.room_id = p_room and sm.user_id = r.driver_id;
  select sm.user_id into nxt from public.surf_members sm
   where sm.room_id = p_room and sm.last_seen > now() - interval '45 seconds'
   order by case when cur_joined is null or (sm.joined_at, sm.user_id) > (cur_joined, r.driver_id) then 0 else 1 end,
            sm.joined_at, sm.user_id
   limit 1;
  if nxt is null then
    -- Nobody online: keep the driver if they're still here, else the longest-standing member.
    if exists (select 1 from public.surf_members sm where sm.room_id = p_room and sm.user_id = r.driver_id) then nxt := r.driver_id;
    else select sm.user_id into nxt from public.surf_members sm where sm.room_id = p_room order by sm.joined_at, sm.user_id limit 1;
    end if;
  end if;
  update public.surf_rooms set driver_id = nxt, turn_ends_at = case when nxt is null then null else now() + make_interval(secs => r.turn_secs) end
   where id = p_room;
end $$;

create or replace function public.surf_tidy(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.surf_rooms;
  nh uuid;
begin
  select * into r from public.surf_rooms where id = p_room for update;
  if r.id is null or r.ended_at is not null then return; end if;
  delete from public.surf_members sm where sm.room_id = p_room and sm.last_seen < now() - interval '3 minutes';
  if not exists (select 1 from public.surf_members sm where sm.room_id = p_room) then
    update public.surf_rooms set ended_at = now(), driver_id = null, turn_ends_at = null where id = p_room;
    return;
  end if;
  if r.host_id is null or not public.surf_online(p_room, r.host_id, interval '90 seconds') then
    select sm.user_id into nh from public.surf_members sm where sm.room_id = p_room and sm.last_seen > now() - interval '45 seconds' order by sm.joined_at, sm.user_id limit 1;
    if nh is null and (r.host_id is null or not exists (select 1 from public.surf_members sm where sm.room_id = p_room and sm.user_id = r.host_id)) then
      select sm.user_id into nh from public.surf_members sm where sm.room_id = p_room order by sm.joined_at, sm.user_id limit 1;
    end if;
    if nh is not null and nh is distinct from r.host_id then update public.surf_rooms set host_id = nh where id = p_room; end if;
  end if;
  -- The turn is up, or the driver has gone: next driver.
  if r.driver_id is null or r.turn_ends_at is null or now() >= r.turn_ends_at
     or not public.surf_online(p_room, r.driver_id) then
    perform public.surf_next_driver(p_room);
  end if;
end $$;

create or replace function public.surf_drop_member(p_room uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.surf_rooms;
begin
  select * into r from public.surf_rooms where id = p_room for update;
  if r.id is null then return; end if;
  delete from public.surf_members sm where sm.room_id = p_room and sm.user_id = p_user;
  if r.driver_id = p_user then perform public.surf_next_driver(p_room); end if;
  perform public.surf_tidy(p_room);
end $$;

create or replace function public.surf_require_member(p_room uuid)
returns public.surf_rooms language plpgsql security definer set search_path = '' as $$
declare r public.surf_rooms;
begin
  if (select auth.uid()) is null then raise exception 'Log in first'; end if;
  select * into r from public.surf_rooms where id = p_room for update;
  if r.id is null then raise exception 'That room doesn’t exist'; end if;
  if r.ended_at is not null then raise exception 'This room has closed'; end if;
  if not exists (select 1 from public.surf_members sm where sm.room_id = p_room and sm.user_id = (select auth.uid())) then
    raise exception 'Join the room first';
  end if;
  return r;
end $$;

-- --------------------------------------------------------------------- actions
create or replace function public.create_surf(p_name text, p_turn_secs integer, p_listed boolean default true)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  nm text := left(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), 60);
  secs integer := coalesce(p_turn_secs, 180);
  rid uuid;
  x record;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if nm = '' then raise exception 'Give the room a name'; end if;
  if secs not in (60, 120, 180, 300, 600) then raise exception 'Pick how long each turn lasts'; end if;
  if (select count(*) from public.surf_rooms where host_id = me and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'You’ve opened a lot of rooms. Try again in a bit.';
  end if;
  for x in select sm.room_id from public.surf_members sm where sm.user_id = me loop
    perform public.surf_drop_member(x.room_id, me);
  end loop;
  insert into public.surf_rooms (name, host_id, driver_id, turn_secs, turn_ends_at, listed)
  values (nm, me, me, secs, now() + make_interval(secs => secs), coalesce(p_listed, true)) returning id into rid;
  insert into public.surf_members (room_id, user_id) values (rid, me);
  return rid;
end $$;

create or replace function public.join_surf(p_room uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  r public.surf_rooms;
  x record;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  select * into r from public.surf_rooms where id = p_room;
  if r.id is null then raise exception 'That room doesn’t exist'; end if;
  if r.ended_at is not null then raise exception 'This room has closed'; end if;
  if me = any(r.kicked) then raise exception 'The host removed you from this room'; end if;
  for x in select sm.room_id from public.surf_members sm where sm.user_id = me and sm.room_id <> p_room loop
    perform public.surf_drop_member(x.room_id, me);
  end loop;
  perform 1 from public.surf_rooms where id = p_room for update;
  if not exists (select 1 from public.surf_members sm where sm.room_id = p_room and sm.user_id = me)
     and (select count(*) from public.surf_members sm where sm.room_id = p_room) >= r.max_people then
    raise exception 'This room is full';
  end if;
  insert into public.surf_members (room_id, user_id) values (p_room, me)
  on conflict (room_id, user_id) do update set last_seen = now();
  perform public.surf_tidy(p_room);
  return now();
end $$;

create or replace function public.leave_surf(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Log in first'; end if;
  perform public.surf_drop_member(p_room, (select auth.uid()));
end $$;

create or replace function public.surf_ping(p_room uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
begin
  update public.surf_members sm set last_seen = now() where sm.room_id = p_room and sm.user_id = (select auth.uid());
  if not found then raise exception 'You’re not in this room'; end if;
  perform public.surf_tidy(p_room);
  return now();
end $$;

-- The driver opens a page: a web address, or "search:<lang>:<words>".
create or replace function public.surf_go(p_room uuid, p_url text, p_title text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  r public.surf_rooms;
  u text := btrim(coalesce(p_url, ''));
begin
  r := public.surf_require_member(p_room);
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if r.driver_id is distinct from me then raise exception 'It’s not your turn to drive'; end if;
  if r.turn_ends_at is not null and now() > r.turn_ends_at + interval '3 seconds' then raise exception 'Your turn is over'; end if;
  if u !~ '^(https?://[^\s]+|search:[a-z-]{2,10}:.+)$' or char_length(u) > 2000 then raise exception 'That isn’t a web address'; end if;
  if (select count(*) from public.surf_visits v where v.room_id = p_room and v.at > now() - interval '1 minute') >= 40 then
    raise exception 'Slow down a little';
  end if;
  update public.surf_rooms set page_url = u, page_title = left(btrim(coalesce(p_title, '')), 200), page_at = now(), page_by = me where id = p_room;
  insert into public.surf_visits (room_id, user_id, url, title) values (p_room, me, u, left(btrim(coalesce(p_title, '')), 200));
  delete from public.surf_visits v where v.room_id = p_room and v.id not in (select v2.id from public.surf_visits v2 where v2.room_id = p_room order by v2.at desc limit 50);
  update public.surf_members sm set last_seen = now() where sm.room_id = p_room and sm.user_id = me;
end $$;

-- The page's real title, once it's loaded (only for the page that's open).
create or replace function public.surf_set_title(p_room uuid, p_url text, p_title text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.surf_rooms;
begin
  r := public.surf_require_member(p_room);
  if r.page_url is distinct from p_url or coalesce(r.page_title, '') <> '' then return; end if;
  update public.surf_rooms set page_title = left(btrim(coalesce(p_title, '')), 200) where id = p_room;
  update public.surf_visits v set title = left(btrim(coalesce(p_title, '')), 200)
   where v.id = (select v2.id from public.surf_visits v2 where v2.room_id = p_room and v2.url = p_url order by v2.at desc limit 1) and coalesce(v.title, '') = '';
end $$;

-- Pass the wheel: the driver can any time, the host can skip someone, and
-- anyone can once the turn is up or the driver has gone away.
create or replace function public.surf_pass(p_room uuid, p_from uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  r public.surf_rooms;
begin
  r := public.surf_require_member(p_room);
  if r.driver_id is distinct from p_from then return; end if; -- already moved on
  if not (me = r.driver_id or me = r.host_id or public.is_staff()
          or r.turn_ends_at is null or now() >= r.turn_ends_at - interval '1 second'
          or not public.surf_online(p_room, r.driver_id)) then
    raise exception 'It’s not your turn to drive';
  end if;
  perform public.surf_next_driver(p_room);
end $$;

create or replace function public.surf_update(p_room uuid, p_name text, p_turn_secs integer, p_listed boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  r public.surf_rooms;
  nm text := left(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), 60);
begin
  r := public.surf_require_member(p_room);
  if r.host_id is distinct from me then raise exception 'Only the host can change the room'; end if;
  if nm = '' then raise exception 'Give the room a name'; end if;
  if p_turn_secs not in (60, 120, 180, 300, 600) then raise exception 'Pick how long each turn lasts'; end if;
  update public.surf_rooms set name = nm, turn_secs = p_turn_secs, listed = coalesce(p_listed, listed) where id = p_room;
end $$;

create or replace function public.surf_kick(p_room uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  r public.surf_rooms;
begin
  if me is null then raise exception 'Log in first'; end if;
  select * into r from public.surf_rooms where id = p_room for update;
  if r.id is null or r.ended_at is not null then return; end if;
  if r.host_id is distinct from me and not public.is_staff() then raise exception 'Only the host can remove people'; end if;
  if p_user = me then raise exception 'You can’t remove yourself. Leave the room instead.'; end if;
  update public.surf_rooms set kicked = array_append(kicked, p_user) where id = p_room and not (p_user = any(kicked));
  perform public.surf_drop_member(p_room, p_user);
end $$;

create or replace function public.end_surf(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.surf_rooms;
begin
  if (select auth.uid()) is null then raise exception 'Log in first'; end if;
  select * into r from public.surf_rooms where id = p_room for update;
  if r.id is null or r.ended_at is not null then return; end if;
  if r.host_id is distinct from (select auth.uid()) and not public.is_staff() then raise exception 'Only the host can close the room'; end if;
  update public.surf_rooms set ended_at = now(), driver_id = null, turn_ends_at = null where id = p_room;
end $$;

create or replace function public.live_surfs()
returns table(id uuid, name text, host_id uuid, driver_id uuid, created_at timestamptz, online integer, members integer, page_title text, page_url text, turn_secs integer)
language sql stable set search_path = '' as $$
  select r.id, r.name, r.host_id, r.driver_id, r.created_at,
         (select count(*)::int from public.surf_members sm where sm.room_id = r.id and sm.last_seen > now() - interval '45 seconds'),
         (select count(*)::int from public.surf_members sm where sm.room_id = r.id),
         r.page_title, r.page_url, r.turn_secs
    from public.surf_rooms r
   where r.ended_at is null and r.listed
     and exists (select 1 from public.surf_members sm where sm.room_id = r.id and sm.last_seen > now() - interval '2 minutes')
   order by 6 desc, r.created_at desc
   limit 100
$$;

create or replace function public.send_surf_message(p_room uuid, p_body text)
returns public.surf_messages language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  recent integer;
  msg public.surf_messages;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if not exists (select 1 from public.surf_rooms sr where sr.id = p_room and sr.ended_at is null) then raise exception 'This room has closed'; end if;
  if not exists (select 1 from public.surf_members sm where sm.room_id = p_room and sm.user_id = me) then raise exception 'Join the room first'; end if;
  select count(*) into recent from public.surf_messages smsg where smsg.user_id = me and smsg.created_at > now() - interval '10 seconds';
  insert into public.surf_messages (room_id, user_id, body) values (p_room, me, public.chat_clean(p_body, recent)) returning * into msg;
  update public.surf_members sm set last_seen = now() where sm.room_id = p_room and sm.user_id = me;
  return msg;
end $$;

-- Only the actions are callable; the helpers run inside them.
revoke all on function public.surf_online(uuid, uuid, interval), public.surf_next_driver(uuid), public.surf_tidy(uuid),
  public.surf_drop_member(uuid, uuid), public.surf_require_member(uuid) from public, anon, authenticated;
revoke all on function public.create_surf(text, integer, boolean), public.join_surf(uuid), public.leave_surf(uuid), public.surf_ping(uuid),
  public.surf_go(uuid, text, text), public.surf_set_title(uuid, text, text), public.surf_pass(uuid, uuid),
  public.surf_update(uuid, text, integer, boolean), public.surf_kick(uuid, uuid), public.end_surf(uuid), public.send_surf_message(uuid, text) from public, anon;
grant execute on function public.create_surf(text, integer, boolean), public.join_surf(uuid), public.leave_surf(uuid), public.surf_ping(uuid),
  public.surf_go(uuid, text, text), public.surf_set_title(uuid, text, text), public.surf_pass(uuid, uuid),
  public.surf_update(uuid, text, integer, boolean), public.surf_kick(uuid, uuid), public.end_surf(uuid), public.send_surf_message(uuid, text) to authenticated;
grant execute on function public.live_surfs() to anon, authenticated;

alter table public.surf_rooms replica identity full;
alter table public.surf_members replica identity full;
alter table public.surf_visits replica identity full;
alter table public.surf_messages replica identity full;
alter publication supabase_realtime add table public.surf_rooms, public.surf_members, public.surf_visits, public.surf_messages;
