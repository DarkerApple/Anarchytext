-- Clocks for the turn-based games: each player gets a time bank (picked when
-- the game is started); the time you take on your turn comes off yours, and
-- if you run out you lose. Nothing is removed: new functions get new names.
alter table public.game_rooms
  add column if not exists clock_secs integer,   -- time per player; null = no clock
  add column if not exists clock0 integer,       -- ms left for seat 0 when the current turn began
  add column if not exists clock1 integer,       -- ms left for seat 1
  add column if not exists turn_at timestamptz;  -- when the current turn began

create or replace function public.game_clock_ok(p_game text, p_secs integer)
returns boolean language sql immutable set search_path = '' as $$
  select p_secs is null or (p_game = 'chess' and p_secs in (60, 180, 300, 600))
      or (p_game = 'walls' and p_secs in (60, 120, 300))
      or (p_game = 'tictactoe' and p_secs in (15, 30, 60))
$$;

create or replace function public.create_game_timed(p_game text, p_listed boolean default true, p_seat smallint default null, p_clock integer default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  gid uuid;
  seat smallint := coalesce(p_seat, floor(random() * 2)::smallint);
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if p_game is null or p_game not in ('tictactoe', 'chess', 'walls', 'runner') then raise exception 'Unknown game'; end if;
  if seat not between 0 and 1 then raise exception 'Unknown seat'; end if;
  if not public.game_clock_ok(p_game, p_clock) then raise exception 'Pick a time for the clock'; end if;
  if (select count(*) from public.game_rooms where host_id = me and created_at > now() - interval '1 hour') >= 40 then
    raise exception 'You’ve started a lot of games — try again in a bit';
  end if;
  update public.game_rooms set status = 'done', ended_at = now(), updated_at = now(), result = jsonb_build_object('winner', null, 'reason', 'cancelled')
   where host_id = me and game = p_game and status = 'waiting';
  update public.game_rooms set status = 'done', ended_at = now(), result = jsonb_build_object('winner', null, 'reason', 'cancelled')
   where status = 'waiting' and created_at < now() - interval '1 day';
  update public.game_rooms set status = 'done', ended_at = now(), result = jsonb_build_object('winner', null, 'reason', 'abandoned')
   where status = 'playing' and updated_at < now() - interval '3 days';
  insert into public.game_rooms (game, host_id, listed, clock_secs) values (p_game, me, coalesce(p_listed, true), p_clock) returning id into gid;
  insert into public.game_players (room_id, user_id, seat) values (gid, me, seat);
  return gid;
end $$;
revoke all on function public.create_game_timed(text, boolean, smallint, integer) from public, anon;
grant execute on function public.create_game_timed(text, boolean, smallint, integer) to authenticated;

create or replace function public.join_game(p_room uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  g public.game_rooms;
  taken smallint;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  select * into g from public.game_rooms where id = p_room for update;
  if g.id is null then raise exception 'That game doesn’t exist'; end if;
  if public.game_seat(p_room, me) is not null then
    update public.game_players set last_seen = now() where room_id = p_room and user_id = me;
    return now();
  end if;
  if g.status = 'done' then raise exception 'This game is over'; end if;
  if g.status = 'playing' then raise exception 'This game already has two players'; end if;
  select gp.seat into taken from public.game_players gp where gp.room_id = p_room limit 1;
  insert into public.game_players (room_id, user_id, seat) values (p_room, me, case when taken = 0 then 1 else 0 end);
  -- Jump Race starts with a countdown, so both players start together. Clocks start now.
  update public.game_rooms
     set status = 'playing', updated_at = now(),
         started_at = now() + case when g.game = 'runner' then interval '4 seconds' else interval '0 seconds' end,
         clock0 = g.clock_secs * 1000, clock1 = g.clock_secs * 1000, turn_at = now()
   where id = p_room;
  return now();
end $$;

create or replace function public.game_move(p_room uuid, p_index integer, p_move jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  g public.game_rooms;
  seat smallint;
  n integer;
  left_ms integer;
begin
  g := public.game_require_player(p_room);
  seat := public.game_seat(p_room, (select auth.uid()));
  if g.status <> 'playing' then raise exception 'This game is over'; end if;
  if g.game not in ('tictactoe', 'chess', 'walls') then raise exception 'That move isn’t allowed'; end if;
  n := jsonb_array_length(g.moves);
  if p_index is distinct from n then raise exception 'The board changed — try that again'; end if;
  if n % 2 <> seat then raise exception 'It’s not your turn'; end if;
  if p_move is null or jsonb_typeof(p_move) not in ('object', 'number', 'string') or char_length(p_move::text) > 80 then raise exception 'That move isn’t allowed'; end if;
  if n >= 1000 then raise exception 'That’s a lot of moves — this game is over'; end if;
  if g.clock_secs is not null and g.turn_at is not null then
    left_ms := (case when seat = 0 then g.clock0 else g.clock1 end) - (extract(epoch from now() - g.turn_at) * 1000)::integer;
    if left_ms <= 0 then
      perform public.game_finish(p_room, (1 - seat)::smallint, 'time');
      return; -- the clock ran out before the move: game over
    end if;
  end if;
  update public.game_rooms
     set moves = moves || jsonb_build_array(p_move), draw_offer = null, updated_at = now(),
         clock0 = case when left_ms is not null and seat = 0 then left_ms else clock0 end,
         clock1 = case when left_ms is not null and seat = 1 then left_ms else clock1 end,
         turn_at = now()
   where id = p_room;
  update public.game_players set last_seen = now() where room_id = p_room and user_id = (select auth.uid());
end $$;

-- The player to move ran out of time: anyone in the game can call it.
create or replace function public.game_flag(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  g public.game_rooms;
  side smallint;
  left_ms integer;
begin
  g := public.game_require_player(p_room);
  if g.status <> 'playing' or g.clock_secs is null or g.turn_at is null or g.game not in ('tictactoe', 'chess', 'walls') then return; end if;
  side := (jsonb_array_length(g.moves) % 2)::smallint;
  left_ms := (case when side = 0 then g.clock0 else g.clock1 end) - (extract(epoch from now() - g.turn_at) * 1000)::integer;
  if left_ms > 0 then raise exception 'There’s still time on the clock'; end if;
  perform public.game_finish(p_room, (1 - side)::smallint, 'time');
end $$;
revoke all on function public.game_flag(uuid) from public, anon;
grant execute on function public.game_flag(uuid) to authenticated;

create or replace function public.game_rematch(p_room uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  g public.game_rooms;
  seat smallint;
  gid uuid;
begin
  g := public.game_require_player(p_room);
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if g.status <> 'done' then raise exception 'Finish this game first'; end if;
  if g.next_room is not null then return g.next_room; end if;
  seat := public.game_seat(p_room, me);
  insert into public.game_rooms (game, host_id, listed, clock_secs) values (g.game, me, false, g.clock_secs) returning id into gid;
  insert into public.game_players (room_id, user_id, seat) values (gid, me, 1 - seat);
  update public.game_rooms set next_room = gid, updated_at = now() where id = p_room;
  return gid;
end $$;

create or replace function public.open_games_timed(p_game text default null)
returns table(id uuid, game text, host_id uuid, host_seat smallint, created_at timestamptz, clock_secs integer)
language sql stable set search_path = '' as $$
  select g.id, g.game, g.host_id, gp.seat, g.created_at, g.clock_secs
    from public.game_rooms g
    join public.game_players gp on gp.room_id = g.id and gp.user_id = g.host_id
   where g.status = 'waiting' and g.listed
     and (p_game is null or g.game = p_game)
     and gp.last_seen > now() - interval '2 minutes'
   order by g.created_at desc
   limit 50
$$;
grant execute on function public.open_games_timed(text) to anon, authenticated;
