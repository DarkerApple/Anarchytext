-- ===================================================================
-- Games: a Games section with Watch Party, Chess, Tic-tac-toe, Wall Race
-- and Jump Race, plus more Watch Party settings.
--
-- Board games (chess, tic-tac-toe, wall race) are a list of moves. The
-- database keeps the order honest (players take turns, one move at a time);
-- every player's app replays the moves with the game's rules, so a move
-- that breaks them loses the game for whoever made it.
--
-- Jump Race: both players run the same course (from the room's seed),
-- starting together. Each reports how far they got; the farther one wins.
--
-- Everyone in a game checks in every 15 seconds. If your opponent has been
-- gone for a minute you can claim the win.
-- ===================================================================

-- ------------------------------------------------- Watch Party settings ---
alter table public.parties add column settings jsonb not null default '{}'::jsonb;
alter table public.parties add column skip_votes uuid[] not null default '{}';
alter table public.party_items add column music boolean;

-- Settings with anything missing or unknown filled in with the default.
--   allow       any | music | video | youtube   what can be added
--   max_len     0 (no limit) | 300 | 600 | 1200 | 3600 seconds per pick
--   per_person  1 | 3 | 5 | 10 | 25             picks queued per person (Take turns)
--   control     picker | leader                 who can play, pause and skip
--                                               (the leader always can)
--   vote_skip   true | false                    everyone can vote to skip;
--                                               a majority of people online skips
--   listed      true | false                    shown under "Live now"
--   max_people  2 | 5 | 10 | 20 | 50
--   repeats     true | false                    the same link more than once
create or replace function public.party_clean_settings(p jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'allow', case when p->>'allow' in ('any', 'music', 'video', 'youtube') then p->>'allow' else 'any' end,
    'max_len', case when jsonb_typeof(p->'max_len') = 'number' and (p->>'max_len')::numeric in (0, 300, 600, 1200, 3600) then (p->>'max_len')::int else 0 end,
    'per_person', case when jsonb_typeof(p->'per_person') = 'number' and (p->>'per_person')::numeric in (1, 3, 5, 10, 25) then (p->>'per_person')::int else 25 end,
    'control', case when p->>'control' in ('picker', 'leader') then p->>'control' else 'picker' end,
    'vote_skip', case when jsonb_typeof(p->'vote_skip') = 'boolean' then (p->>'vote_skip')::boolean else true end,
    'listed', case when jsonb_typeof(p->'listed') = 'boolean' then (p->>'listed')::boolean else true end,
    'max_people', case when jsonb_typeof(p->'max_people') = 'number' and (p->>'max_people')::numeric in (2, 5, 10, 20, 50) then (p->>'max_people')::int else 50 end,
    'repeats', case when jsonb_typeof(p->'repeats') = 'boolean' then (p->>'repeats')::boolean else true end
  )
$$;

-- SoundCloud and Spotify links are music.
create or replace function public.party_music_site(p_url text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_url ~* '^https?://(www\.|m\.)?(soundcloud\.com|open\.spotify\.com)/', false)
$$;

-- Same as before, and clears skip votes whenever something new starts.
create or replace function public.party_pick_next(p_party uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  p public.parties;
  nid uuid;
  nby uuid;
  njoined timestamptz;
begin
  select * into p from public.parties where id = p_party for update;
  if p.id is null or p.ended_at is not null then return; end if;
  if p.mode = 'leader' then
    select i.id, i.added_by into nid, nby from public.party_items i
     where i.party_id = p_party and i.played_at is null order by i.seq limit 1;
    select m.joined_at into njoined from public.party_members m where m.party_id = p_party and m.user_id = nby;
  else
    select q.id, m.user_id, m.joined_at into nid, nby, njoined
      from public.party_members m
      cross join lateral (
        select i.id, i.seq from public.party_items i
         where i.party_id = p_party and i.added_by = m.user_id and i.played_at is null
         order by i.seq limit 1
      ) q
     where m.party_id = p_party and m.last_seen > now() - interval '45 seconds'
     order by case when p.turn_user is null or p.turn_at is null or (m.joined_at, m.user_id) > (p.turn_at, p.turn_user) then 0 else 1 end,
              m.joined_at, m.user_id
     limit 1;
  end if;
  if nid is null then
    if p.now_item is not null or cardinality(p.skip_votes) > 0 then
      update public.parties set now_item = null, started_at = null, paused_at = null, skip_votes = '{}' where id = p_party;
    end if;
    return;
  end if;
  update public.party_items set played_at = now() where id = nid;
  -- A two-second head start so every player can load before it begins.
  update public.parties
     set now_item = nid, turn_user = nby, turn_at = coalesce(njoined, now()),
         started_at = now() + interval '2 seconds', paused_at = null, skip_votes = '{}'
   where id = p_party;
end $$;

drop function public.create_party(text, text);
create function public.create_party(p_name text, p_mode text, p_settings jsonb default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  nm text := public.party_clean_name(p_name);
  pid uuid;
  r record;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if p_mode is null or p_mode not in ('turns', 'leader') then raise exception 'Pick how the party plays things'; end if;
  if nm = '' then raise exception 'Give the party a name'; end if;
  if (select count(*) from public.parties where host_id = me and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'You’ve started a lot of parties — try again in a bit';
  end if;
  for r in select m.party_id from public.party_members m where m.user_id = me loop
    perform public.party_drop_member(r.party_id, me);
  end loop;
  insert into public.parties (name, host_id, mode, settings) values (nm, me, p_mode, public.party_clean_settings(p_settings)) returning id into pid;
  insert into public.party_members (party_id, user_id) values (pid, me);
  return pid;
end $$;

create or replace function public.join_party(p_party uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  p public.parties;
  r record;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  select * into p from public.parties where id = p_party;
  if p.id is null then raise exception 'That party doesn’t exist'; end if;
  if p.ended_at is not null then raise exception 'This party has ended'; end if;
  if me = any(p.kicked) then raise exception 'The party leader removed you from this party'; end if;
  for r in select m.party_id from public.party_members m where m.user_id = me and m.party_id <> p_party loop
    perform public.party_drop_member(r.party_id, me);
  end loop;
  perform 1 from public.parties where id = p_party for update;
  if not exists (select 1 from public.party_members where party_id = p_party and user_id = me)
     and (select count(*) from public.party_members where party_id = p_party) >= (public.party_clean_settings(p.settings)->>'max_people')::int then
    raise exception 'This party is full';
  end if;
  insert into public.party_members (party_id, user_id) values (p_party, me)
  on conflict (party_id, user_id) do update set last_seen = now();
  perform public.party_tidy(p_party);
  return now();
end $$;

drop function public.party_add(uuid, text, text, text, text, integer);
create function public.party_add(p_party uuid, p_url text, p_kind text, p_title text, p_thumb text, p_duration integer, p_music boolean default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  p public.parties;
  s jsonb;
  iid uuid;
  lim integer;
  maxlen integer;
begin
  p := public.party_require_member(p_party);
  s := public.party_clean_settings(p.settings);
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if p.mode = 'leader' and p.host_id is distinct from me then raise exception 'Only the party leader picks what plays in this party'; end if;
  if p_kind is null or p_kind not in ('youtube', 'video', 'audio', 'embed', 'link') then raise exception 'That link can’t be played'; end if;
  if p_url is null or p_url !~ '^https?://' or char_length(p_url) > 2000 then raise exception 'That isn’t a link'; end if;
  if s->>'allow' = 'youtube' and p_kind <> 'youtube' then raise exception 'This party only plays YouTube videos'; end if;
  if s->>'allow' = 'video' and (p_kind in ('audio', 'link') or (p_kind = 'embed' and public.party_music_site(p_url))) then
    raise exception 'This party only plays videos';
  end if;
  if s->>'allow' = 'music' and not (p_kind = 'audio' or (p_kind = 'embed' and public.party_music_site(p_url)) or (p_kind = 'youtube' and p_music is distinct from false)) then
    raise exception 'This party only plays music';
  end if;
  maxlen := (s->>'max_len')::int;
  if maxlen > 0 and p_duration > maxlen then raise exception 'That’s longer than this party allows'; end if;
  if not (s->>'repeats')::boolean and exists (select 1 from public.party_items i where i.party_id = p_party and i.url = p_url) then
    raise exception 'That’s already been picked in this party';
  end if;
  lim := case when p.mode = 'turns' then (s->>'per_person')::int else 25 end;
  if (select count(*) from public.party_items i where i.party_id = p_party and i.added_by = me and i.played_at is null) >= lim then
    raise exception 'You’ve queued as many picks as this party allows';
  end if;
  insert into public.party_items (party_id, added_by, url, kind, title, thumb, duration, music)
  values (p_party, me, p_url, p_kind, left(btrim(coalesce(p_title, '')), 200),
          case when p_thumb ~ '^https://' and char_length(p_thumb) <= 2000 then p_thumb end,
          case when p_duration between 1 and 86400 then p_duration end, p_music)
  returning id into iid;
  update public.party_members set last_seen = now() where party_id = p_party and user_id = me;
  if p.now_item is null then perform public.party_pick_next(p_party); end if;
  return iid;
end $$;

-- Who can play, pause and skip what's on now.
create or replace function public.party_can_control(p public.parties, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p.host_id = p_user
      or (public.party_clean_settings(p.settings)->>'control' = 'picker'
          and exists (select 1 from public.party_items i where i.id = p.now_item and i.added_by = p_user))
$$;

create or replace function public.party_advance(p_party uuid, p_from uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  p public.parties;
  it public.party_items;
begin
  p := public.party_require_member(p_party);
  if p.now_item is distinct from p_from then return; end if;
  if p.now_item is not null then
    select * into it from public.party_items where id = p.now_item;
    if not (public.party_can_control(p, me)
            or (it.duration is not null and p.paused_at is null and now() >= p.started_at + make_interval(secs => greatest(it.duration - 3, 0)))
            or (not public.party_online(p_party, p.host_id) and not public.party_online(p_party, it.added_by))) then
      raise exception 'Only the party leader or whoever picked this can skip it';
    end if;
  end if;
  perform public.party_pick_next(p_party);
end $$;

create or replace function public.party_control(p_party uuid, p_action text, p_pos real) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  p public.parties;
  pos double precision;
begin
  p := public.party_require_member(p_party);
  if p.now_item is null then return; end if;
  if not public.party_can_control(p, me) then raise exception 'Only the party leader or whoever picked this can control it'; end if;
  pos := coalesce(p_pos, case when p.paused_at is not null then p.paused_at else extract(epoch from now() - p.started_at) end);
  pos := greatest(0, least(86400, pos));
  if p_action = 'pause' then
    update public.parties set paused_at = pos where id = p_party;
  elsif p_action = 'play' then
    update public.parties set paused_at = null, started_at = now() - make_interval(secs => pos) where id = p_party;
  elsif p_action = 'seek' then
    if p.paused_at is not null then
      update public.parties set paused_at = pos where id = p_party;
    else
      update public.parties set started_at = now() - make_interval(secs => pos) where id = p_party;
    end if;
  else
    raise exception 'Unknown action';
  end if;
end $$;

-- How long something lasts, once a player knows. Something longer than the
-- party allows is skipped as soon as that's known.
create or replace function public.party_set_duration(p_item uuid, p_seconds integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  it public.party_items;
  p public.parties;
  maxlen integer;
begin
  select * into it from public.party_items where id = p_item;
  if it.id is null or it.duration is not null or p_seconds is null or p_seconds not between 1 and 86400 then return; end if;
  select * into p from public.parties pa where pa.id = it.party_id;
  if me is distinct from it.added_by and me is distinct from p.host_id then return; end if;
  update public.party_items set duration = p_seconds where id = p_item and duration is null;
  maxlen := (public.party_clean_settings(p.settings)->>'max_len')::int;
  if maxlen > 0 and p_seconds > maxlen and p.now_item = p_item and p.ended_at is null then
    perform public.party_pick_next(p.id);
  end if;
end $$;

-- A vote to skip what's on. A majority of the people online skips it.
create or replace function public.party_vote_skip(p_party uuid, p_item uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  p public.parties;
  votes uuid[];
  online integer;
  yes integer;
begin
  p := public.party_require_member(p_party);
  if not (public.party_clean_settings(p.settings)->>'vote_skip')::boolean then raise exception 'Voting to skip is off in this party'; end if;
  if p.now_item is null or p.now_item is distinct from p_item then return; end if;
  votes := case when me = any(p.skip_votes) then p.skip_votes else array_append(p.skip_votes, me) end;
  update public.parties set skip_votes = votes where id = p_party;
  update public.party_members set last_seen = now() where party_id = p_party and user_id = me;
  select count(*) into online from public.party_members m where m.party_id = p_party and m.last_seen > now() - interval '45 seconds';
  select count(*) into yes from public.party_members m where m.party_id = p_party and m.user_id = any(votes) and m.last_seen > now() - interval '45 seconds';
  if yes >= online / 2 + 1 then perform public.party_pick_next(p_party); end if;
end $$;

drop function public.party_update(uuid, text, text);
create function public.party_update(p_party uuid, p_name text, p_mode text, p_settings jsonb default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  p public.parties;
  nm text := public.party_clean_name(p_name);
begin
  p := public.party_require_member(p_party);
  if p.host_id is distinct from (select auth.uid()) then raise exception 'Only the party leader can do that'; end if;
  if p_mode is null or p_mode not in ('turns', 'leader') then raise exception 'Pick how the party plays things'; end if;
  if nm = '' then raise exception 'Give the party a name'; end if;
  update public.parties
     set name = nm, mode = p_mode,
         settings = case when p_settings is null then settings else public.party_clean_settings(p_settings) end
   where id = p_party;
end $$;

drop function public.live_parties();
create function public.live_parties()
returns table (id uuid, name text, host_id uuid, mode text, created_at timestamptz, online integer, members integer, now_title text, now_thumb text, now_kind text, allow text)
language sql stable security invoker set search_path = '' as $$
  select p.id, p.name, p.host_id, p.mode, p.created_at,
         (select count(*)::int from public.party_members m where m.party_id = p.id and m.last_seen > now() - interval '45 seconds'),
         (select count(*)::int from public.party_members m where m.party_id = p.id),
         i.title, i.thumb, i.kind,
         public.party_clean_settings(p.settings)->>'allow'
    from public.parties p
    left join public.party_items i on i.id = p.now_item
   where p.ended_at is null
     and (public.party_clean_settings(p.settings)->>'listed')::boolean
     and exists (select 1 from public.party_members m where m.party_id = p.id and m.last_seen > now() - interval '2 minutes')
   order by 6 desc, p.created_at desc
   limit 100
$$;

revoke execute on function public.party_clean_settings(jsonb) from public, anon, authenticated;
revoke execute on function public.party_music_site(text) from public, anon, authenticated;
revoke execute on function public.party_can_control(public.parties, uuid) from public, anon, authenticated;
revoke execute on function public.create_party(text, text, jsonb) from public, anon;
revoke execute on function public.party_add(uuid, text, text, text, text, integer, boolean) from public, anon;
revoke execute on function public.party_vote_skip(uuid, uuid) from public, anon;
revoke execute on function public.party_update(uuid, text, text, jsonb) from public, anon;
grant execute on function public.create_party(text, text, jsonb) to authenticated;
grant execute on function public.party_add(uuid, text, text, text, text, integer, boolean) to authenticated;
grant execute on function public.party_vote_skip(uuid, uuid) to authenticated;
grant execute on function public.party_update(uuid, text, text, jsonb) to authenticated;
grant execute on function public.live_parties() to anon, authenticated;
-- live_parties runs as the caller, and reads settings through this.
grant execute on function public.party_clean_settings(jsonb) to anon, authenticated;

-- ------------------------------------------------------------- games ---
create table public.game_rooms (
  id uuid primary key default gen_random_uuid(),
  game text not null check (game in ('tictactoe', 'chess', 'walls', 'runner')),
  host_id uuid references public.profiles(id) on delete set null,
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'done')),
  listed boolean not null default true,
  seed integer not null default floor(random() * 2147483647)::int,
  moves jsonb not null default '[]'::jsonb,
  scores jsonb not null default '{}'::jsonb,
  draw_offer smallint check (draw_offer is null or draw_offer between 0 and 1),
  result jsonb,
  next_room uuid references public.game_rooms(id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  updated_at timestamptz not null default now(),
  ended_at timestamptz
);

create table public.game_players (
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  seat smallint not null check (seat between 0 and 1),
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (room_id, user_id),
  unique (room_id, seat)
);

create index game_rooms_waiting on public.game_rooms (game, created_at desc) where status = 'waiting';
create index game_rooms_status on public.game_rooms (status, updated_at);
create index game_rooms_created on public.game_rooms (created_at desc);
create index game_rooms_host on public.game_rooms (host_id);
create index game_rooms_next on public.game_rooms (next_room);
create index game_players_user on public.game_players (user_id);

alter table public.game_rooms enable row level security;
alter table public.game_players enable row level security;
create policy "anyone sees games" on public.game_rooms for select to anon, authenticated using (true);
create policy "anyone sees who plays" on public.game_players for select to anon, authenticated using (true);
revoke insert, update, delete on public.game_rooms, public.game_players from anon, authenticated;

create or replace function public.game_seat(p_room uuid, p_user uuid) returns smallint
language sql stable security definer set search_path = '' as $$
  select gp.seat from public.game_players gp where gp.room_id = p_room and gp.user_id = p_user
$$;

-- The room, locked, with a check that you're playing in it.
create or replace function public.game_require_player(p_room uuid) returns public.game_rooms
language plpgsql security definer set search_path = '' as $$
declare g public.game_rooms;
begin
  if (select auth.uid()) is null then raise exception 'Log in first'; end if;
  select * into g from public.game_rooms where id = p_room for update;
  if g.id is null then raise exception 'That game doesn’t exist'; end if;
  if public.game_seat(p_room, (select auth.uid())) is null then raise exception 'You’re not playing in this game'; end if;
  return g;
end $$;

create or replace function public.game_finish(p_room uuid, p_winner smallint, p_reason text) returns void
language sql security definer set search_path = '' as $$
  update public.game_rooms
     set status = 'done', draw_offer = null, ended_at = now(), updated_at = now(),
         result = jsonb_build_object('winner', p_winner, 'reason', p_reason)
   where id = p_room and status <> 'done'
$$;

-- Starts a game and waits for someone to join. p_seat: 0 moves first
-- (white in chess), 1 second; null picks at random.
create or replace function public.create_game(p_game text, p_listed boolean default true, p_seat smallint default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  gid uuid;
  seat smallint := coalesce(p_seat, floor(random() * 2)::smallint);
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if p_game is null or p_game not in ('tictactoe', 'chess', 'walls', 'runner') then raise exception 'Unknown game'; end if;
  if seat not between 0 and 1 then raise exception 'Unknown seat'; end if;
  if (select count(*) from public.game_rooms where host_id = me and created_at > now() - interval '1 hour') >= 40 then
    raise exception 'You’ve started a lot of games — try again in a bit';
  end if;
  -- A new invite replaces your older ones for the same game.
  update public.game_rooms set status = 'done', ended_at = now(), updated_at = now(), result = jsonb_build_object('winner', null, 'reason', 'cancelled')
   where host_id = me and game = p_game and status = 'waiting';
  -- Tidy up: invites nobody took, and games everyone walked away from.
  update public.game_rooms set status = 'done', ended_at = now(), result = jsonb_build_object('winner', null, 'reason', 'cancelled')
   where status = 'waiting' and created_at < now() - interval '1 day';
  update public.game_rooms set status = 'done', ended_at = now(), result = jsonb_build_object('winner', null, 'reason', 'abandoned')
   where status = 'playing' and updated_at < now() - interval '3 days';
  insert into public.game_rooms (game, host_id, listed) values (p_game, me, coalesce(p_listed, true)) returning id into gid;
  insert into public.game_players (room_id, user_id, seat) values (gid, me, seat);
  return gid;
end $$;

-- Takes the free seat. Returns the server's clock.
create or replace function public.join_game(p_room uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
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
  -- Jump Race starts with a countdown, so both players start together.
  update public.game_rooms
     set status = 'playing', updated_at = now(),
         started_at = now() + case when g.game = 'runner' then interval '4 seconds' else interval '0 seconds' end
   where id = p_room;
  return now();
end $$;

-- Leaving: cancels an invite, or resigns a game in play.
create or replace function public.leave_game(p_room uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.game_rooms;
  seat smallint;
begin
  g := public.game_require_player(p_room);
  seat := public.game_seat(p_room, (select auth.uid()));
  if g.status = 'waiting' then perform public.game_finish(p_room, null, 'cancelled');
  elsif g.status = 'playing' then perform public.game_finish(p_room, (1 - seat)::smallint, 'resign');
  end if;
end $$;

-- A move in a board game. p_index is how many moves were made before it,
-- so a move made against an old position is turned down.
create or replace function public.game_move(p_room uuid, p_index integer, p_move jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.game_rooms;
  seat smallint;
  n integer;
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
  update public.game_rooms set moves = moves || jsonb_build_array(p_move), draw_offer = null, updated_at = now() where id = p_room;
  update public.game_players set last_seen = now() where room_id = p_room and user_id = (select auth.uid());
end $$;

-- The rules say the game is over (checkmate, three in a row, a pawn home…).
-- Every player's app works this out from the moves; the first to report it
-- records it. p_upto must match the number of moves made.
create or replace function public.game_over(p_room uuid, p_upto integer, p_winner smallint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare g public.game_rooms;
begin
  g := public.game_require_player(p_room);
  if g.status <> 'playing' or p_upto is distinct from jsonb_array_length(g.moves) then return; end if;
  if p_reason is null or p_reason not in ('checkmate', 'stalemate', 'repetition', 'fifty', 'material', 'line', 'full', 'goal', 'illegal') then raise exception 'Unknown result'; end if;
  if p_winner is not null and p_winner not between 0 and 1 then raise exception 'Unknown result'; end if;
  perform public.game_finish(p_room, p_winner, p_reason);
end $$;

-- Jump Race: how far you got. When both have reported, the farther one wins.
create or replace function public.game_report(p_room uuid, p_score integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.game_rooms;
  seat smallint;
  a integer;
  b integer;
begin
  g := public.game_require_player(p_room);
  seat := public.game_seat(p_room, (select auth.uid()));
  if g.game <> 'runner' or g.status <> 'playing' then return; end if;
  if p_score is null or p_score not between 0 and 100000000 then raise exception 'That score isn’t allowed'; end if;
  if now() < g.started_at then raise exception 'The race hasn’t started yet'; end if;
  if g.scores ? seat::text then return; end if;
  g.scores := g.scores || jsonb_build_object(seat::text, p_score);
  update public.game_rooms set scores = g.scores, updated_at = now() where id = p_room;
  update public.game_players set last_seen = now() where room_id = p_room and user_id = (select auth.uid());
  if g.scores ? '0' and g.scores ? '1' then
    a := (g.scores->>'0')::int;
    b := (g.scores->>'1')::int;
    perform public.game_finish(p_room, case when a > b then 0 when b > a then 1 end::smallint, 'race');
  end if;
end $$;

-- Your opponent has been gone for a minute: the win is yours.
create or replace function public.game_claim(p_room uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.game_rooms;
  seat smallint;
begin
  g := public.game_require_player(p_room);
  seat := public.game_seat(p_room, (select auth.uid()));
  if g.status <> 'playing' then return; end if;
  if exists (select 1 from public.game_players gp where gp.room_id = p_room and gp.seat <> seat and gp.last_seen > now() - interval '60 seconds') then
    raise exception 'They’re still here — give them a minute';
  end if;
  perform public.game_finish(p_room, seat, 'away');
end $$;

-- Chess draw offers: offer, accept or decline.
create or replace function public.game_draw(p_room uuid, p_action text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.game_rooms;
  seat smallint;
begin
  g := public.game_require_player(p_room);
  seat := public.game_seat(p_room, (select auth.uid()));
  if g.status <> 'playing' or g.game <> 'chess' then return; end if;
  if p_action = 'offer' then
    if g.draw_offer is null then update public.game_rooms set draw_offer = seat, updated_at = now() where id = p_room;
    elsif g.draw_offer <> seat then perform public.game_finish(p_room, null, 'agreed');
    end if;
  elsif p_action = 'accept' then
    if g.draw_offer is distinct from (1 - seat) then raise exception 'There’s no draw offer to accept'; end if;
    perform public.game_finish(p_room, null, 'agreed');
  elsif p_action = 'decline' then
    if g.draw_offer = 1 - seat then update public.game_rooms set draw_offer = null, updated_at = now() where id = p_room; end if;
  else
    raise exception 'Unknown action';
  end if;
end $$;

-- "I'm still here." Returns the server's clock (anyone can ask).
create or replace function public.game_ping(p_room uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is not null then
    update public.game_players set last_seen = now() where room_id = p_room and user_id = (select auth.uid());
  end if;
  return now();
end $$;

-- Play again: the first to ask opens a new game (and takes the other
-- color/turn); the other player joins it from the old one.
create or replace function public.game_rematch(p_room uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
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
  insert into public.game_rooms (game, host_id, listed) values (g.game, me, false) returning id into gid;
  insert into public.game_players (room_id, user_id, seat) values (gid, me, 1 - seat);
  update public.game_rooms set next_room = gid, updated_at = now() where id = p_room;
  return gid;
end $$;

-- Invites waiting for an opponent, from people who are around.
create or replace function public.open_games(p_game text default null)
returns table (id uuid, game text, host_id uuid, host_seat smallint, created_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select g.id, g.game, g.host_id, gp.seat, g.created_at
    from public.game_rooms g
    join public.game_players gp on gp.room_id = g.id and gp.user_id = g.host_id
   where g.status = 'waiting' and g.listed
     and (p_game is null or g.game = p_game)
     and gp.last_seen > now() - interval '2 minutes'
   order by g.created_at desc
   limit 50
$$;

-- How busy each game is: invites waiting, games on now, games today.
create or replace function public.games_overview()
returns table (game text, waiting integer, playing integer, today integer)
language sql stable security invoker set search_path = '' as $$
  select k.game,
         (select count(*)::int from public.game_rooms g join public.game_players gp on gp.room_id = g.id and gp.user_id = g.host_id
           where g.game = k.game and g.status = 'waiting' and g.listed and gp.last_seen > now() - interval '2 minutes'),
         (select count(*)::int from public.game_rooms g
           where g.game = k.game and g.status = 'playing'
             and exists (select 1 from public.game_players gp where gp.room_id = g.id and gp.last_seen > now() - interval '2 minutes')),
         (select count(*)::int from public.game_rooms g where g.game = k.game and g.started_at > now() - interval '1 day')
    from (values ('tictactoe'), ('chess'), ('walls'), ('runner')) as k(game)
$$;

-- Your games: on now, waiting, or finished in the last day.
create or replace function public.my_games()
returns setof public.game_rooms
language sql stable security invoker set search_path = '' as $$
  select g.* from public.game_rooms g
   where exists (select 1 from public.game_players gp where gp.room_id = g.id and gp.user_id = (select auth.uid()))
     and (g.status <> 'done' or g.ended_at > now() - interval '1 day')
     and coalesce(g.result->>'reason', '') <> 'cancelled'
   order by g.updated_at desc
   limit 30
$$;

revoke execute on function public.game_seat(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.game_require_player(uuid) from public, anon, authenticated;
revoke execute on function public.game_finish(uuid, smallint, text) from public, anon, authenticated;
revoke execute on function public.create_game(text, boolean, smallint) from public, anon;
revoke execute on function public.join_game(uuid) from public, anon;
revoke execute on function public.leave_game(uuid) from public, anon;
revoke execute on function public.game_move(uuid, integer, jsonb) from public, anon;
revoke execute on function public.game_over(uuid, integer, smallint, text) from public, anon;
revoke execute on function public.game_report(uuid, integer) from public, anon;
revoke execute on function public.game_claim(uuid) from public, anon;
revoke execute on function public.game_draw(uuid, text) from public, anon;
revoke execute on function public.game_rematch(uuid) from public, anon;
grant execute on function public.create_game(text, boolean, smallint) to authenticated;
grant execute on function public.join_game(uuid) to authenticated;
grant execute on function public.leave_game(uuid) to authenticated;
grant execute on function public.game_move(uuid, integer, jsonb) to authenticated;
grant execute on function public.game_over(uuid, integer, smallint, text) to authenticated;
grant execute on function public.game_report(uuid, integer) to authenticated;
grant execute on function public.game_claim(uuid) to authenticated;
grant execute on function public.game_draw(uuid, text) to authenticated;
grant execute on function public.game_rematch(uuid) to authenticated;
grant execute on function public.game_ping(uuid) to anon, authenticated;
grant execute on function public.open_games(text) to anon, authenticated;
grant execute on function public.games_overview() to anon, authenticated;
grant execute on function public.my_games() to authenticated;

alter publication supabase_realtime add table public.game_rooms, public.game_players;
