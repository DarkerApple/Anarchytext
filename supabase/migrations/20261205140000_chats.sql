-- Chats: one-to-one and group chats, like a messenger. Text only: no
-- pictures or files, so they take very little room. Messages have small
-- number ids, and "read up to" is one number per person per chat, which
-- also gives each message its "not read yet" count.
--
-- One-to-one: there's only ever one chat per pair. Leaving it hides it and
-- clears what you saw; a new message brings it back. When both have left,
-- the chat and its messages are deleted.
-- Groups: anyone in the group can invite more people (they only see what
-- comes after they join), rename it, or leave. The last one out deletes it.
create table public.chat_rooms (
  id uuid primary key default gen_random_uuid(),
  is_group boolean not null default false,
  name text check (name is null or char_length(name) between 1 and 50),
  pair text unique, -- one-to-one: the two people's ids, in order
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now()
);

create table public.chat_members (
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  since bigint not null default 0,     -- sees the messages after this one
  last_read bigint not null default 0, -- has read up to this message
  hidden boolean not null default false, -- left a one-to-one chat
  muted boolean not null default false,
  primary key (room_id, user_id)
);
create index chat_members_user on public.chat_members (user_id);

-- kind: 't' text, 'i' invited (body: the ids), 'l' left, 'n' renamed (body: the name), 'x' unsent
create table public.chat_messages (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  kind text not null default 't' check (kind in ('t', 'i', 'l', 'n', 'x')),
  body text not null default '' check (char_length(body) <= 4000),
  created_at timestamptz not null default now()
);
create index chat_messages_room on public.chat_messages (room_id, id);
create index chat_messages_user on public.chat_messages (user_id, created_at);

-- Where you start seeing a chat's messages (null: you're not in it).
create or replace function public.chat_since(p_room uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select since from public.chat_members where room_id = p_room and user_id = (select auth.uid());
$$;
revoke all on function public.chat_since(uuid) from public, anon;
grant execute on function public.chat_since(uuid) to authenticated;

alter table public.chat_rooms enable row level security;
alter table public.chat_members enable row level security;
alter table public.chat_messages enable row level security;
revoke all on public.chat_rooms, public.chat_members, public.chat_messages from anon, authenticated;
grant select on public.chat_rooms, public.chat_members, public.chat_messages to authenticated;
create policy "people in a chat see it" on public.chat_rooms for select to authenticated
  using (public.chat_since(id) is not null);
create policy "people in a chat see who's in it" on public.chat_members for select to authenticated
  using (public.chat_since(room_id) is not null);
create policy "people in a chat read what came after they joined" on public.chat_messages for select to authenticated
  using (id > public.chat_since(room_id));

-- Has either of them blocked the other?
create or replace function public.chat_blocked(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_settings s
    where (s.user_id = a and b = any(s.blocked)) or (s.user_id = b and a = any(s.blocked)));
$$;
revoke all on function public.chat_blocked(uuid, uuid) from public, anon, authenticated;

-- Shared checks for starting chats.
create or replace function public.chat_can_start(me uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if (select count(*) from public.chat_rooms where created_by = me and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'You’re starting chats too fast. Wait a little.';
  end if;
end $$;
revoke all on function public.chat_can_start(uuid) from public, anon, authenticated;

-- A one-to-one chat with someone: the one you already have, or a new one.
create or replace function public.chat_open(p_user uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  k text;
  r uuid;
begin
  if me is null then raise exception 'Log in first'; end if;
  if p_user = me then raise exception 'That’s you'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'Can’t find that person'; end if;
  if public.chat_blocked(me, p_user) then raise exception 'You can’t message this person'; end if;
  k := least(me::text, p_user::text) || ':' || greatest(me::text, p_user::text);
  select id into r from public.chat_rooms where pair = k;
  if r is null then
    perform public.chat_can_start(me);
    insert into public.chat_rooms (is_group, pair, created_by) values (false, k, me)
      on conflict (pair) do nothing returning id into r;
    if r is null then select id into r from public.chat_rooms where pair = k; end if;
  end if;
  insert into public.chat_members (room_id, user_id) values (r, me), (r, p_user) on conflict do nothing;
  update public.chat_members set hidden = false where room_id = r and user_id = me and hidden;
  return r;
end $$;
revoke all on function public.chat_open(uuid) from public, anon;
grant execute on function public.chat_open(uuid) to authenticated;

-- A new group chat with these people (and you).
create or replace function public.chat_group(p_users uuid[], p_name text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  people uuid[];
  nm text := nullif(btrim(coalesce(p_name, '')), '');
  r uuid;
  m bigint;
begin
  perform public.chat_can_start(me);
  select coalesce(array_agg(distinct u), '{}') into people from unnest(p_users) u
    where u <> me and exists (select 1 from public.profiles p where p.id = u);
  if cardinality(people) < 1 then raise exception 'Pick someone to chat with'; end if;
  if cardinality(people) > 99 then raise exception 'A group can have up to 100 people'; end if;
  if exists (select 1 from unnest(people) u where public.chat_blocked(me, u)) then raise exception 'Some of these people can’t be added'; end if;
  if nm is not null and char_length(nm) > 50 then raise exception 'That name is too long'; end if;
  insert into public.chat_rooms (is_group, name, created_by) values (true, nm, me) returning id into r;
  insert into public.chat_members (room_id, user_id) select r, u from unnest(people || me) u;
  insert into public.chat_messages (room_id, user_id, kind, body) values (r, me, 'i', array_to_string(people, ',')) returning id into m;
  update public.chat_members set last_read = m where room_id = r and user_id = me;
  return r;
end $$;
revoke all on function public.chat_group(uuid[], text) from public, anon;
grant execute on function public.chat_group(uuid[], text) to authenticated;

-- Invite more people to a group. They see the chat from here on.
create or replace function public.chat_invite(p_room uuid, p_users uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  people uuid[];
  m bigint;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if not exists (select 1 from public.chat_rooms where id = p_room and is_group) then raise exception 'You can only invite people to a group chat'; end if;
  if not exists (select 1 from public.chat_members where room_id = p_room and user_id = me) then raise exception 'You’re not in this chat'; end if;
  perform 1 from public.chat_rooms where id = p_room for update;
  select coalesce(array_agg(distinct u), '{}') into people from unnest(p_users) u
    where exists (select 1 from public.profiles p where p.id = u)
      and not exists (select 1 from public.chat_members x where x.room_id = p_room and x.user_id = u);
  if cardinality(people) < 1 then raise exception 'They’re already in this chat'; end if;
  if (select count(*) from public.chat_members where room_id = p_room) + cardinality(people) > 100 then raise exception 'A group can have up to 100 people'; end if;
  if exists (select 1 from unnest(people) u where public.chat_blocked(me, u)) then raise exception 'Some of these people can’t be added'; end if;
  insert into public.chat_messages (room_id, user_id, kind, body) values (p_room, me, 'i', array_to_string(people, ',')) returning id into m;
  insert into public.chat_members (room_id, user_id, since, last_read) select p_room, u, m - 1, m - 1 from unnest(people) u;
  update public.chat_members set last_read = m where room_id = p_room and user_id = me;
  update public.chat_rooms set last_at = now() where id = p_room;
end $$;
revoke all on function public.chat_invite(uuid, uuid[]) from public, anon;
grant execute on function public.chat_invite(uuid, uuid[]) to authenticated;

-- Leave a chat. The last one out deletes it, messages and all.
create or replace function public.chat_leave(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  grp boolean;
  top bigint;
begin
  if me is null then raise exception 'Log in first'; end if;
  select is_group into grp from public.chat_rooms where id = p_room for update;
  if grp is null or not exists (select 1 from public.chat_members where room_id = p_room and user_id = me) then return; end if;
  if grp then
    delete from public.chat_members where room_id = p_room and user_id = me;
    if exists (select 1 from public.chat_members where room_id = p_room) then
      insert into public.chat_messages (room_id, user_id, kind) values (p_room, me, 'l');
    else
      delete from public.chat_rooms where id = p_room;
    end if;
  else
    select coalesce(max(id), 0) into top from public.chat_messages where room_id = p_room;
    update public.chat_members set hidden = true, since = top, last_read = top where room_id = p_room and user_id = me;
    if not exists (select 1 from public.chat_members where room_id = p_room and not hidden) then
      delete from public.chat_rooms where id = p_room;
    end if;
  end if;
end $$;
revoke all on function public.chat_leave(uuid) from public, anon;
grant execute on function public.chat_leave(uuid) to authenticated;

create or replace function public.chat_send(p_room uuid, p_body text)
returns public.chat_messages language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  b text := btrim(coalesce(p_body, ''));
  grp boolean;
  other uuid;
  m public.chat_messages;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if b = '' then raise exception 'Write something first'; end if;
  if char_length(b) > 1000 then raise exception 'That message is too long'; end if;
  select is_group into grp from public.chat_rooms where id = p_room;
  if grp is null or not exists (select 1 from public.chat_members where room_id = p_room and user_id = me) then raise exception 'You’re not in this chat'; end if;
  if not grp then
    select user_id into other from public.chat_members where room_id = p_room and user_id <> me;
    if other is null then raise exception 'This person isn’t here any more'; end if;
    if public.chat_blocked(me, other) then raise exception 'You can’t message this person'; end if;
  end if;
  if (select count(*) from public.chat_messages where user_id = me and created_at > now() - interval '10 seconds') >= 10 then
    raise exception 'You’re sending messages too fast. Wait a moment.';
  end if;
  insert into public.chat_messages (room_id, user_id, body) values (p_room, me, b) returning * into m;
  update public.chat_rooms set last_at = m.created_at where id = p_room;
  update public.chat_members set last_read = m.id, hidden = false where room_id = p_room and user_id = me;
  update public.chat_members set hidden = false where room_id = p_room and hidden;
  return m;
end $$;
revoke all on function public.chat_send(uuid, text) from public, anon;
grant execute on function public.chat_send(uuid, text) to authenticated;

-- You've read up to this message.
create or replace function public.chat_read(p_room uuid, p_upto bigint)
returns void language sql security definer set search_path = '' as $$
  update public.chat_members set last_read = least(p_upto, (select coalesce(max(id), 0) from public.chat_messages where room_id = p_room))
  where room_id = p_room and user_id = (select auth.uid()) and last_read < p_upto;
$$;
revoke all on function public.chat_read(uuid, bigint) from public, anon;
grant execute on function public.chat_read(uuid, bigint) to authenticated;

create or replace function public.chat_rename(p_room uuid, p_name text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  nm text := nullif(btrim(coalesce(p_name, '')), '');
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if nm is not null and char_length(nm) > 50 then raise exception 'That name is too long'; end if;
  if not exists (select 1 from public.chat_rooms where id = p_room and is_group) then raise exception 'Only group chats have names'; end if;
  if not exists (select 1 from public.chat_members where room_id = p_room and user_id = me) then raise exception 'You’re not in this chat'; end if;
  if (select name from public.chat_rooms where id = p_room) is not distinct from nm then return; end if;
  update public.chat_rooms set name = nm, last_at = now() where id = p_room;
  insert into public.chat_messages (room_id, user_id, kind, body) values (p_room, me, 'n', coalesce(nm, ''));
end $$;
revoke all on function public.chat_rename(uuid, text) from public, anon;
grant execute on function public.chat_rename(uuid, text) to authenticated;

-- Take back a message you sent in the last 5 minutes (for everyone).
create or replace function public.chat_unsend(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'Log in first'; end if;
  update public.chat_messages set kind = 'x', body = ''
  where id = p_id and user_id = me and kind = 't' and created_at > now() - interval '5 minutes';
  if not found then raise exception 'You can only unsend your messages from the last 5 minutes'; end if;
end $$;
revoke all on function public.chat_unsend(bigint) from public, anon;
grant execute on function public.chat_unsend(bigint) to authenticated;

create or replace function public.chat_mute(p_room uuid, p_on boolean)
returns void language sql security definer set search_path = '' as $$
  update public.chat_members set muted = coalesce(p_on, false) where room_id = p_room and user_id = (select auth.uid());
$$;
revoke all on function public.chat_mute(uuid, boolean) from public, anon;
grant execute on function public.chat_mute(uuid, boolean) to authenticated;

-- Your chats, newest first: who's in each (up to 4 faces), the last message,
-- and how many you haven't read.
create or replace function public.my_chats()
returns table (id uuid, is_group boolean, name text, created_at timestamptz, members integer, faces uuid[],
  last_read bigint, muted boolean, unread integer,
  msg_id bigint, msg_user uuid, msg_kind text, msg_body text, msg_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.id, r.is_group, r.name, r.created_at,
    (select count(*) from public.chat_members x where x.room_id = r.id)::int,
    array(select x.user_id from public.chat_members x where x.room_id = r.id and x.user_id <> m.user_id order by x.joined_at limit 4),
    m.last_read, m.muted,
    (select count(*) from (select 1 from public.chat_messages c
      where c.room_id = r.id and c.id > greatest(m.last_read, m.since) and c.user_id is distinct from m.user_id limit 301) z)::int,
    lm.id, lm.user_id, lm.kind, left(lm.body, 200), lm.created_at
  from public.chat_members m
  join public.chat_rooms r on r.id = m.room_id
  left join lateral (select c.* from public.chat_messages c where c.room_id = r.id and c.id > m.since order by c.id desc limit 1) lm on true
  where m.user_id = (select auth.uid()) and not m.hidden
  order by coalesce(lm.created_at, r.created_at) desc
  limit 300;
$$;
revoke all on function public.my_chats() from public, anon;
grant execute on function public.my_chats() to authenticated;

-- Live: new messages, unsent ones, who's read what, and new people.
alter publication supabase_realtime add table public.chat_messages;
alter publication supabase_realtime add table public.chat_members;
