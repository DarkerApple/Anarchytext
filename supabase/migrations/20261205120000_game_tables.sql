-- Game tables: a group that stays together round after round. Anyone can
-- sit down; the two at the front of the line play a match (an ordinary game
-- room) while everyone else waits and watches. When the match ends the line
-- moves (the winner stays on, or everyone takes turns) and the next match
-- starts. Nothing is removed: new functions get new names, and game_finish
-- keeps its signature.

create table public.game_tables (
  id uuid primary key default gen_random_uuid(),
  game text not null check (game in ('tictactoe', 'chess', 'walls', 'runner')),
  host_id uuid references public.profiles(id) on delete set null,
  listed boolean not null default true,
  clock_secs integer,
  options jsonb not null default '{}'::jsonb,
  rotation text not null default 'winner' check (rotation in ('winner', 'turns')),
  room_id uuid references public.game_rooms(id) on delete set null, -- the match on now (or the one that just ended)
  round integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ended_at timestamptz
);

create table public.game_table_members (
  table_id uuid not null references public.game_tables(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  queued_at timestamptz not null default now(), -- place in line: earliest plays next
  last_seen timestamptz not null default now(),
  wins integer not null default 0,
  played integer not null default 0,
  primary key (table_id, user_id)
);

create index game_tables_open on public.game_tables (game, updated_at desc) where ended_at is null;
create index game_table_members_user on public.game_table_members (user_id);
alter table public.game_rooms add column if not exists table_id uuid references public.game_tables(id) on delete set null;
create index game_rooms_table on public.game_rooms (table_id) where table_id is not null;

alter table public.game_tables enable row level security;
alter table public.game_table_members enable row level security;
create policy "anyone sees tables" on public.game_tables for select to anon, authenticated using (true);
create policy "anyone sees who sits at a table" on public.game_table_members for select to anon, authenticated using (true);
alter publication supabase_realtime add table public.game_tables, public.game_table_members;

-- When a match at a table ends, the line moves: the winner keeps their place
-- (so they play again) and the loser goes to the back; on a draw, or when the
-- table takes turns, both go to the back.
create or replace function public.game_finish(p_room uuid, p_winner smallint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.game_rooms;
  rot text;
  s0 uuid;
  s1 uuid;
  w uuid;
  l uuid;
begin
  update public.game_rooms
     set status = 'done', draw_offer = null, ended_at = now(), updated_at = now(),
         result = jsonb_build_object('winner', p_winner, 'reason', p_reason)
   where id = p_room and status <> 'done'
  returning * into r;
  if r.id is null or r.table_id is null then return; end if;
  select user_id into s0 from public.game_players where room_id = p_room and seat = 0;
  select user_id into s1 from public.game_players where room_id = p_room and seat = 1;
  select rotation into rot from public.game_tables where id = r.table_id;
  update public.game_table_members set played = played + 1 where table_id = r.table_id and user_id in (s0, s1);
  if p_winner is not null then
    w := case when p_winner = 0 then s0 else s1 end;
    l := case when p_winner = 0 then s1 else s0 end;
    update public.game_table_members set wins = wins + 1 where table_id = r.table_id and user_id = w;
  end if;
  if p_winner is not null and rot = 'winner' then
    update public.game_table_members set queued_at = now() where table_id = r.table_id and user_id = l;
  else
    update public.game_table_members set queued_at = now() where table_id = r.table_id and user_id = coalesce(w, s0);
    update public.game_table_members set queued_at = now() + interval '1 millisecond' where table_id = r.table_id and user_id = coalesce(l, s1);
  end if;
  update public.game_tables set updated_at = now() where id = r.table_id;
end $$;

-- Starts the next match if the table is ready: no match on, the last one
-- ended a few seconds ago (time to see how it went), and two people here.
-- Returns the match on now (or the last one), or null.
create or replace function public.table_advance(p_table uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  t public.game_tables;
  r public.game_rooms;
  a uuid;
  b uuid;
  s smallint := floor(random() * 2)::smallint;
  gid uuid;
begin
  select * into t from public.game_tables where id = p_table for update;
  if t.id is null or t.ended_at is not null then return null; end if;
  if t.room_id is not null then
    select * into r from public.game_rooms where id = t.room_id;
    if r.id is not null and (r.status <> 'done' or r.ended_at > now() - interval '5 seconds') then return r.id; end if;
  end if;
  select m.user_id into a from public.game_table_members m
   where m.table_id = p_table and m.last_seen > now() - interval '45 seconds' order by m.queued_at, m.joined_at limit 1;
  select m.user_id into b from public.game_table_members m
   where m.table_id = p_table and m.last_seen > now() - interval '45 seconds' order by m.queued_at, m.joined_at offset 1 limit 1;
  if b is null then return t.room_id; end if;
  insert into public.game_rooms (game, host_id, listed, clock_secs, options, table_id, status, started_at, clock0, clock1, turn_at)
  values (t.game, a, false, t.clock_secs, t.options, t.id, 'playing',
          now() + case when t.game = 'runner' then interval '4 seconds' else interval '0 seconds' end,
          t.clock_secs * 1000, t.clock_secs * 1000, now())
  returning id into gid;
  insert into public.game_players (room_id, user_id, seat) values (gid, a, s), (gid, b, (1 - s)::smallint);
  update public.game_tables set room_id = gid, round = round + 1, updated_at = now() where id = p_table;
  return gid;
end $$;

create or replace function public.table_create(p_game text, p_listed boolean default true, p_clock integer default null, p_level text default null, p_rotation text default 'winner')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  tid uuid;
  opts jsonb := '{}'::jsonb;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if p_game is null or p_game not in ('tictactoe', 'chess', 'walls', 'runner') then raise exception 'Unknown game'; end if;
  if not public.game_clock_ok(p_game, p_clock) then raise exception 'Pick a time for the clock'; end if;
  if coalesce(p_rotation, 'winner') not in ('winner', 'turns') then raise exception 'Unknown option'; end if;
  if p_game = 'runner' then
    if coalesce(p_level, 'normal') not in ('easy', 'normal', 'hard', 'insane') then raise exception 'Pick a difficulty'; end if;
    opts := jsonb_build_object('level', coalesce(p_level, 'normal'));
  end if;
  if (select count(*) from public.game_tables where host_id = me and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'You’ve started a lot of games — try again in a bit';
  end if;
  -- Tidy up: tables everyone walked away from.
  update public.game_tables set ended_at = now() where ended_at is null and updated_at < now() - interval '1 day'
     and not exists (select 1 from public.game_table_members m where m.table_id = game_tables.id and m.last_seen > now() - interval '1 day');
  insert into public.game_tables (game, host_id, listed, clock_secs, options, rotation)
  values (p_game, me, coalesce(p_listed, true), p_clock, opts, coalesce(p_rotation, 'winner'))
  returning id into tid;
  insert into public.game_table_members (table_id, user_id) values (tid, me);
  return tid;
end $$;

-- Sit down at a table (or say you're still there). Returns the server's clock.
create or replace function public.table_join(p_table uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  t public.game_tables;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  select * into t from public.game_tables where id = p_table;
  if t.id is null then raise exception 'That game doesn’t exist'; end if;
  if t.ended_at is not null then raise exception 'This game is over'; end if;
  if not exists (select 1 from public.game_table_members where table_id = p_table and user_id = me) then
    if (select count(*) from public.game_table_members where table_id = p_table) >= 16 then raise exception 'This table is full'; end if;
    insert into public.game_table_members (table_id, user_id) values (p_table, me);
  else
    update public.game_table_members set last_seen = now() where table_id = p_table and user_id = me;
  end if;
  update public.game_tables set updated_at = now() where id = p_table;
  perform public.table_advance(p_table);
  return now();
end $$;

-- Still here (members), and start the next match when it's time.
create or replace function public.table_ping(p_table uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is not null and exists (select 1 from public.game_table_members where table_id = p_table and user_id = me) then
    update public.game_table_members set last_seen = now() where table_id = p_table and user_id = me;
    perform public.table_advance(p_table);
  end if;
  return now();
end $$;

-- The next round, when the last one has had its moment (members only).
create or replace function public.table_next(p_table uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'Log in first'; end if;
  if not exists (select 1 from public.game_table_members where table_id = p_table and user_id = me) then raise exception 'Sit down at the table first'; end if;
  update public.game_table_members set last_seen = now() where table_id = p_table and user_id = me;
  return public.table_advance(p_table);
end $$;

-- Get up from the table: resigns a match you're playing; the table goes on.
create or replace function public.table_leave(p_table uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  t public.game_tables;
  seat smallint;
  heir uuid;
begin
  if me is null then raise exception 'Log in first'; end if;
  -- Resign first, without holding the table (finishing a match updates the table too).
  select * into t from public.game_tables where id = p_table;
  if t.id is null then return; end if;
  if t.room_id is not null then
    seat := public.game_seat(t.room_id, me);
    if seat is not null and exists (select 1 from public.game_rooms where id = t.room_id and status = 'playing') then
      perform public.game_finish(t.room_id, (1 - seat)::smallint, 'resign');
    end if;
  end if;
  delete from public.game_table_members where table_id = p_table and user_id = me;
  select m.user_id into heir from public.game_table_members m where m.table_id = p_table order by m.joined_at limit 1;
  if heir is null then
    update public.game_tables set ended_at = now(), updated_at = now() where id = p_table;
  else
    update public.game_tables set host_id = case when host_id = me then heir else host_id end, updated_at = now() where id = p_table;
  end if;
end $$;

-- Tables open to anyone, with people around.
create or replace function public.open_tables(p_game text default null)
returns table (id uuid, game text, host_id uuid, people integer, playing boolean, clock_secs integer, options jsonb, rotation text, created_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select t.id, t.game, t.host_id,
         (select count(*)::int from public.game_table_members m where m.table_id = t.id and m.last_seen > now() - interval '2 minutes'),
         exists (select 1 from public.game_rooms r where r.id = t.room_id and r.status = 'playing'),
         t.clock_secs, t.options, t.rotation, t.created_at
    from public.game_tables t
   where t.ended_at is null and t.listed
     and (p_game is null or t.game = p_game)
     and exists (select 1 from public.game_table_members m where m.table_id = t.id and m.last_seen > now() - interval '2 minutes')
   order by t.updated_at desc
   limit 50
$$;

-- Tables you're sitting at.
create or replace function public.my_tables()
returns setof public.game_tables
language sql stable security invoker set search_path = '' as $$
  select t.* from public.game_tables t
   where t.ended_at is null
     and exists (select 1 from public.game_table_members m where m.table_id = t.id and m.user_id = (select auth.uid()))
   order by t.updated_at desc
   limit 20
$$;

-- How busy each game is, counting tables: someone waiting for a partner, matches on, matches today.
create or replace function public.games_overview2()
returns table (game text, waiting integer, playing integer, today integer)
language sql stable security invoker set search_path = '' as $$
  select k.game,
         (select count(*)::int from public.game_rooms g join public.game_players gp on gp.room_id = g.id and gp.user_id = g.host_id
           where g.game = k.game and g.status = 'waiting' and g.listed and gp.last_seen > now() - interval '2 minutes')
         + (select count(*)::int from public.game_tables t
           where t.game = k.game and t.ended_at is null and t.listed
             and not exists (select 1 from public.game_rooms r where r.id = t.room_id and r.status = 'playing')
             and exists (select 1 from public.game_table_members m where m.table_id = t.id and m.last_seen > now() - interval '2 minutes')),
         (select count(*)::int from public.game_rooms g
           where g.game = k.game and g.status = 'playing'
             and exists (select 1 from public.game_players gp where gp.room_id = g.id and gp.last_seen > now() - interval '2 minutes')),
         (select count(*)::int from public.game_rooms g where g.game = k.game and g.started_at > now() - interval '1 day')
    from (values ('tictactoe'), ('chess'), ('walls'), ('runner')) as k(game)
$$;

revoke all on function public.table_advance(uuid) from public, anon, authenticated;
revoke all on function public.table_create(text, boolean, integer, text, text) from public, anon;
revoke all on function public.table_join(uuid) from public, anon;
revoke all on function public.table_ping(uuid) from public, anon;
revoke all on function public.table_next(uuid) from public, anon;
revoke all on function public.table_leave(uuid) from public, anon;
grant execute on function public.table_create(text, boolean, integer, text, text) to authenticated;
grant execute on function public.table_join(uuid) to authenticated;
grant execute on function public.table_ping(uuid) to authenticated;
grant execute on function public.table_next(uuid) to authenticated;
grant execute on function public.table_leave(uuid) to authenticated;
grant execute on function public.open_tables(text) to anon, authenticated;
grant execute on function public.my_tables() to authenticated;
grant execute on function public.games_overview2() to anon, authenticated;
