-- Game options, picked when a game is started. For now: Jump Race's
-- difficulty ({ "level": "easy" | "normal" | "hard" | "insane" }). Rematches
-- keep them. Nothing is removed: the new create function has a new name.
alter table public.game_rooms add column if not exists options jsonb not null default '{}'::jsonb;

create or replace function public.create_game_opts(p_game text, p_listed boolean default true, p_seat smallint default null, p_clock integer default null, p_level text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  gid uuid;
  seat smallint := coalesce(p_seat, floor(random() * 2)::smallint);
  opts jsonb := '{}'::jsonb;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if p_game is null or p_game not in ('tictactoe', 'chess', 'walls', 'runner') then raise exception 'Unknown game'; end if;
  if seat not between 0 and 1 then raise exception 'Unknown seat'; end if;
  if not public.game_clock_ok(p_game, p_clock) then raise exception 'Pick a time for the clock'; end if;
  if p_game = 'runner' then
    if coalesce(p_level, 'normal') not in ('easy', 'normal', 'hard', 'insane') then raise exception 'Pick a difficulty'; end if;
    opts := jsonb_build_object('level', coalesce(p_level, 'normal'));
  end if;
  if (select count(*) from public.game_rooms where host_id = me and created_at > now() - interval '1 hour') >= 40 then
    raise exception 'You’ve started a lot of games — try again in a bit';
  end if;
  update public.game_rooms set status = 'done', ended_at = now(), updated_at = now(), result = jsonb_build_object('winner', null, 'reason', 'cancelled')
   where host_id = me and game = p_game and status = 'waiting';
  update public.game_rooms set status = 'done', ended_at = now(), result = jsonb_build_object('winner', null, 'reason', 'cancelled')
   where status = 'waiting' and created_at < now() - interval '1 day';
  update public.game_rooms set status = 'done', ended_at = now(), result = jsonb_build_object('winner', null, 'reason', 'abandoned')
   where status = 'playing' and updated_at < now() - interval '3 days';
  insert into public.game_rooms (game, host_id, listed, clock_secs, options) values (p_game, me, coalesce(p_listed, true), p_clock, opts) returning id into gid;
  insert into public.game_players (room_id, user_id, seat) values (gid, me, seat);
  return gid;
end $$;
revoke all on function public.create_game_opts(text, boolean, smallint, integer, text) from public, anon;
grant execute on function public.create_game_opts(text, boolean, smallint, integer, text) to authenticated;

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
  insert into public.game_rooms (game, host_id, listed, clock_secs, options) values (g.game, me, false, g.clock_secs, g.options) returning id into gid;
  insert into public.game_players (room_id, user_id, seat) values (gid, me, 1 - seat);
  update public.game_rooms set next_room = gid, updated_at = now() where id = p_room;
  return gid;
end $$;
