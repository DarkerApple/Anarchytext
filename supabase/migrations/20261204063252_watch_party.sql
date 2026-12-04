-- ===================================================================
-- Watch Party: watch and listen to things together.
--   * Anyone signed in can start a party; people join from the list or a
--     link. You're in one party at a time.
--   * "Take turns": everyone queues their own picks and the party plays one
--     pick from each person in order. "Leader picks": only the party leader
--     adds things, and they play in the order added.
--   * Everyone in the room checks in every 15 seconds. Anyone who hasn't
--     checked in for 45 seconds is offline: their turn is skipped. After 5
--     minutes offline they're removed from the party, with their queued
--     picks. An offline leader hands over to whoever has been there longest
--     and is online.
--   * Playback is shared: the party row says what's playing and when it
--     started (or where it's paused); every player follows that.
-- ===================================================================

create table public.parties (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  host_id uuid references public.profiles(id) on delete set null,
  mode text not null default 'turns' check (mode in ('turns', 'leader')),
  now_item uuid,
  turn_user uuid references public.profiles(id) on delete set null,
  turn_at timestamptz,
  started_at timestamptz,
  paused_at real,
  kicked uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  ended_at timestamptz
);

create table public.party_members (
  party_id uuid not null references public.parties(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (party_id, user_id)
);

create table public.party_items (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references public.parties(id) on delete cascade,
  added_by uuid references public.profiles(id) on delete set null,
  url text not null check (char_length(url) <= 2000 and url ~ '^https?://'),
  kind text not null check (kind in ('youtube', 'video', 'audio', 'embed', 'link')),
  title text not null default '' check (char_length(title) <= 200),
  thumb text check (thumb is null or (char_length(thumb) <= 2000 and thumb ~ '^https://')),
  duration integer check (duration is null or duration between 1 and 86400),
  seq bigint generated always as identity,
  played_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.parties add constraint parties_now_item_fkey foreign key (now_item) references public.party_items(id) on delete set null;
create index parties_live on public.parties (created_at desc) where ended_at is null;
create index parties_host on public.parties (host_id);
create index parties_turn_user on public.parties (turn_user);
create index parties_now_item on public.parties (now_item);
create index party_members_user on public.party_members (user_id);
create index party_items_queue on public.party_items (party_id, seq) where played_at is null;
create index party_items_party on public.party_items (party_id, seq);
create index party_items_added_by on public.party_items (added_by);

alter table public.parties enable row level security;
alter table public.party_members enable row level security;
alter table public.party_items enable row level security;
create policy "anyone sees parties" on public.parties for select to anon, authenticated using (true);
create policy "anyone sees who is in a party" on public.party_members for select to anon, authenticated using (true);
create policy "anyone sees what a party plays" on public.party_items for select to anon, authenticated using (true);
-- Every change goes through the functions below.
revoke insert, update, delete on public.parties, public.party_members, public.party_items from anon, authenticated;

-- ------------------------------------------------------------- internals ---
create or replace function public.party_online(p_party uuid, p_user uuid, p_within interval default interval '45 seconds') returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.party_members m where m.party_id = p_party and m.user_id = p_user and m.last_seen > now() - p_within)
$$;

-- Removes people who've been offline for 5 minutes, finds a new leader if
-- the leader is away, and ends the party when nobody is left.
create or replace function public.party_tidy(p_party uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  p public.parties;
  gone uuid[];
  nh uuid;
begin
  select * into p from public.parties where id = p_party for update;
  if p.id is null or p.ended_at is not null then return; end if;
  with del as (
    delete from public.party_members m where m.party_id = p_party and m.last_seen < now() - interval '5 minutes' returning m.user_id
  ) select coalesce(array_agg(del.user_id), '{}') into gone from del;
  if cardinality(gone) > 0 and p.mode = 'turns' then
    delete from public.party_items i where i.party_id = p_party and i.played_at is null and i.added_by = any(gone);
  end if;
  if p.host_id is null or not public.party_online(p_party, p.host_id, interval '90 seconds') then
    select m.user_id into nh from public.party_members m
     where m.party_id = p_party and m.last_seen > now() - interval '45 seconds'
     order by m.joined_at, m.user_id limit 1;
    -- Nobody online: keep the leader if they're still here, else the longest-standing member.
    if nh is null and (p.host_id is null or not exists (select 1 from public.party_members m where m.party_id = p_party and m.user_id = p.host_id)) then
      select m.user_id into nh from public.party_members m where m.party_id = p_party order by m.joined_at, m.user_id limit 1;
    end if;
    if nh is not null and nh is distinct from p.host_id then
      update public.parties set host_id = nh where id = p_party;
    end if;
  end if;
  if not exists (select 1 from public.party_members m where m.party_id = p_party) then
    update public.parties set ended_at = now(), now_item = null, started_at = null, paused_at = null where id = p_party;
  end if;
end $$;

-- Starts the next thing. Take turns: one pick from each person in the order
-- they joined, skipping anyone offline or with nothing queued.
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
    if p.now_item is not null then
      update public.parties set now_item = null, started_at = null, paused_at = null where id = p_party;
    end if;
    return;
  end if;
  update public.party_items set played_at = now() where id = nid;
  -- A two-second head start so every player can load before it begins.
  update public.parties
     set now_item = nid, turn_user = nby, turn_at = coalesce(njoined, now()),
         started_at = now() + interval '2 seconds', paused_at = null
   where id = p_party;
end $$;

-- Takes someone out of a party (leaving, being removed, or joining another).
create or replace function public.party_drop_member(p_party uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.parties;
begin
  select * into p from public.parties where id = p_party for update;
  if p.id is null then return; end if;
  delete from public.party_members where party_id = p_party and user_id = p_user;
  if p.mode = 'turns' then
    delete from public.party_items where party_id = p_party and added_by = p_user and played_at is null;
  end if;
  perform public.party_tidy(p_party);
end $$;

create or replace function public.party_require_member(p_party uuid) returns public.parties
language plpgsql security definer set search_path = '' as $$
declare p public.parties;
begin
  if (select auth.uid()) is null then raise exception 'Log in first'; end if;
  select * into p from public.parties where id = p_party for update;
  if p.id is null then raise exception 'That party doesn’t exist'; end if;
  if p.ended_at is not null then raise exception 'This party has ended'; end if;
  if not exists (select 1 from public.party_members m where m.party_id = p_party and m.user_id = (select auth.uid())) then
    raise exception 'Join the party first';
  end if;
  return p;
end $$;

create or replace function public.party_clean_name(p_name text) returns text
language sql immutable set search_path = '' as $$
  select left(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), 60)
$$;

-- -------------------------------------------------------------- the API ---
create or replace function public.create_party(p_name text, p_mode text) returns uuid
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
  insert into public.parties (name, host_id, mode) values (nm, me, p_mode) returning id into pid;
  insert into public.party_members (party_id, user_id) values (pid, me);
  return pid;
end $$;

-- Returns the server's clock, so players can line up with it.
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
     and (select count(*) from public.party_members where party_id = p_party) >= 50 then
    raise exception 'This party is full';
  end if;
  insert into public.party_members (party_id, user_id) values (p_party, me)
  on conflict (party_id, user_id) do update set last_seen = now();
  perform public.party_tidy(p_party);
  return now();
end $$;

create or replace function public.leave_party(p_party uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Log in first'; end if;
  perform public.party_drop_member(p_party, (select auth.uid()));
end $$;

-- "I'm still here." Also moves things along if a player never reported the
-- end of something. Returns the server's clock.
create or replace function public.party_ping(p_party uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  p public.parties;
  dur integer;
begin
  update public.party_members set last_seen = now() where party_id = p_party and user_id = (select auth.uid());
  if not found then raise exception 'You’re not in this party'; end if;
  perform public.party_tidy(p_party);
  select * into p from public.parties where id = p_party;
  if p.ended_at is null then
    if p.now_item is null then
      perform public.party_pick_next(p_party);
    elsif p.paused_at is null then
      select i.duration into dur from public.party_items i where i.id = p.now_item;
      if dur is not null and now() > p.started_at + make_interval(secs => dur + 4) then
        perform public.party_pick_next(p_party);
      end if;
    end if;
  end if;
  return now();
end $$;

create or replace function public.party_add(p_party uuid, p_url text, p_kind text, p_title text, p_thumb text, p_duration integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  p public.parties;
  iid uuid;
begin
  p := public.party_require_member(p_party);
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if p.mode = 'leader' and p.host_id is distinct from me then raise exception 'Only the party leader picks what plays in this party'; end if;
  if p_kind is null or p_kind not in ('youtube', 'video', 'audio', 'embed', 'link') then raise exception 'That link can’t be played'; end if;
  if p_url is null or p_url !~ '^https?://' or char_length(p_url) > 2000 then raise exception 'That isn’t a link'; end if;
  if (select count(*) from public.party_items i where i.party_id = p_party and i.added_by = me and i.played_at is null) >= 25 then
    raise exception 'You already have 25 things queued';
  end if;
  insert into public.party_items (party_id, added_by, url, kind, title, thumb, duration)
  values (p_party, me, p_url, p_kind, left(btrim(coalesce(p_title, '')), 200),
          case when p_thumb ~ '^https://' and char_length(p_thumb) <= 2000 then p_thumb end,
          case when p_duration between 1 and 86400 then p_duration end)
  returning id into iid;
  update public.party_members set last_seen = now() where party_id = p_party and user_id = me;
  if p.now_item is null then perform public.party_pick_next(p_party); end if;
  return iid;
end $$;

create or replace function public.party_remove(p_item uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  it public.party_items;
  p public.parties;
begin
  select * into it from public.party_items where id = p_item;
  if it.id is null or it.played_at is not null then return; end if;
  select * into p from public.parties where id = it.party_id for update;
  if it.added_by is distinct from me and p.host_id is distinct from me then raise exception 'You can only remove your own picks'; end if;
  delete from public.party_items where id = p_item;
end $$;

-- Moves on from p_from (ignored if something else is already playing, so
-- several players reporting the same ending only skip once).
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
    if not (p.host_id = me or it.added_by = me
            or (it.duration is not null and p.paused_at is null and now() >= p.started_at + make_interval(secs => greatest(it.duration - 3, 0)))
            or (not public.party_online(p_party, p.host_id) and not public.party_online(p_party, it.added_by))) then
      raise exception 'Only the party leader or whoever picked this can skip it';
    end if;
  end if;
  perform public.party_pick_next(p_party);
end $$;

-- Play, pause or seek (p_pos in seconds) what's playing now.
create or replace function public.party_control(p_party uuid, p_action text, p_pos real) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  p public.parties;
  owner uuid;
  pos double precision;
begin
  p := public.party_require_member(p_party);
  if p.now_item is null then return; end if;
  select i.added_by into owner from public.party_items i where i.id = p.now_item;
  if not (p.host_id = me or owner = me) then raise exception 'Only the party leader or whoever picked this can control it'; end if;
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

-- How long something lasts, once a player knows (the leader's or picker's).
create or replace function public.party_set_duration(p_item uuid, p_seconds integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  it public.party_items;
  host uuid;
begin
  select * into it from public.party_items where id = p_item;
  if it.id is null or it.duration is not null or p_seconds is null or p_seconds not between 1 and 86400 then return; end if;
  select pa.host_id into host from public.parties pa where pa.id = it.party_id;
  if me is distinct from it.added_by and me is distinct from host then return; end if;
  update public.party_items set duration = p_seconds where id = p_item and duration is null;
end $$;

create or replace function public.party_kick(p_party uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  p public.parties;
  owner uuid;
begin
  if me is null then raise exception 'Log in first'; end if;
  select * into p from public.parties where id = p_party for update;
  if p.id is null or p.ended_at is not null then return; end if;
  if p.host_id is distinct from me and not public.is_staff() then raise exception 'Only the party leader can remove people'; end if;
  if p_user = me then raise exception 'You can’t remove yourself — leave the party instead'; end if;
  update public.parties set kicked = array_append(kicked, p_user) where id = p_party and not (p_user = any(kicked));
  select i.added_by into owner from public.party_items i where i.id = p.now_item;
  perform public.party_drop_member(p_party, p_user);
  if owner = p_user and p.mode = 'turns' then perform public.party_pick_next(p_party); end if;
end $$;

-- Hands leadership to another member.
create or replace function public.party_set_host(p_party uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.parties;
begin
  p := public.party_require_member(p_party);
  if p.host_id is distinct from (select auth.uid()) then raise exception 'Only the party leader can do that'; end if;
  if not exists (select 1 from public.party_members m where m.party_id = p_party and m.user_id = p_user) then raise exception 'They’re not in this party'; end if;
  update public.parties set host_id = p_user where id = p_party;
end $$;

create or replace function public.party_update(p_party uuid, p_name text, p_mode text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  p public.parties;
  nm text := public.party_clean_name(p_name);
begin
  p := public.party_require_member(p_party);
  if p.host_id is distinct from (select auth.uid()) then raise exception 'Only the party leader can do that'; end if;
  if p_mode is null or p_mode not in ('turns', 'leader') then raise exception 'Pick how the party plays things'; end if;
  if nm = '' then raise exception 'Give the party a name'; end if;
  update public.parties set name = nm, mode = p_mode where id = p_party;
end $$;

create or replace function public.end_party(p_party uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.parties;
begin
  if (select auth.uid()) is null then raise exception 'Log in first'; end if;
  select * into p from public.parties where id = p_party for update;
  if p.id is null or p.ended_at is not null then return; end if;
  if p.host_id is distinct from (select auth.uid()) and not public.is_staff() then raise exception 'Only the party leader can end the party'; end if;
  update public.parties set ended_at = now(), now_item = null, started_at = null, paused_at = null where id = p_party;
end $$;

-- Parties with someone in them right now, busiest first.
create or replace function public.live_parties()
returns table (id uuid, name text, host_id uuid, mode text, created_at timestamptz, online integer, members integer, now_title text, now_thumb text, now_kind text)
language sql stable security invoker set search_path = '' as $$
  select p.id, p.name, p.host_id, p.mode, p.created_at,
         (select count(*)::int from public.party_members m where m.party_id = p.id and m.last_seen > now() - interval '45 seconds'),
         (select count(*)::int from public.party_members m where m.party_id = p.id),
         i.title, i.thumb, i.kind
    from public.parties p
    left join public.party_items i on i.id = p.now_item
   where p.ended_at is null
     and exists (select 1 from public.party_members m where m.party_id = p.id and m.last_seen > now() - interval '2 minutes')
   order by 6 desc, p.created_at desc
   limit 100
$$;

-- Who can call what over the API.
revoke execute on function public.party_online(uuid, uuid, interval) from public, anon, authenticated;
revoke execute on function public.party_tidy(uuid) from public, anon, authenticated;
revoke execute on function public.party_pick_next(uuid) from public, anon, authenticated;
revoke execute on function public.party_drop_member(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.party_require_member(uuid) from public, anon, authenticated;
revoke execute on function public.party_clean_name(text) from public, anon, authenticated;
revoke execute on function public.create_party(text, text) from public, anon;
revoke execute on function public.join_party(uuid) from public, anon;
revoke execute on function public.leave_party(uuid) from public, anon;
revoke execute on function public.party_ping(uuid) from public, anon;
revoke execute on function public.party_add(uuid, text, text, text, text, integer) from public, anon;
revoke execute on function public.party_remove(uuid) from public, anon;
revoke execute on function public.party_advance(uuid, uuid) from public, anon;
revoke execute on function public.party_control(uuid, text, real) from public, anon;
revoke execute on function public.party_set_duration(uuid, integer) from public, anon;
revoke execute on function public.party_kick(uuid, uuid) from public, anon;
revoke execute on function public.party_set_host(uuid, uuid) from public, anon;
revoke execute on function public.party_update(uuid, text, text) from public, anon;
revoke execute on function public.end_party(uuid) from public, anon;
grant execute on function public.create_party(text, text) to authenticated;
grant execute on function public.join_party(uuid) to authenticated;
grant execute on function public.leave_party(uuid) to authenticated;
grant execute on function public.party_ping(uuid) to authenticated;
grant execute on function public.party_add(uuid, text, text, text, text, integer) to authenticated;
grant execute on function public.party_remove(uuid) to authenticated;
grant execute on function public.party_advance(uuid, uuid) to authenticated;
grant execute on function public.party_control(uuid, text, real) to authenticated;
grant execute on function public.party_set_duration(uuid, integer) to authenticated;
grant execute on function public.party_kick(uuid, uuid) to authenticated;
grant execute on function public.party_set_host(uuid, uuid) to authenticated;
grant execute on function public.party_update(uuid, text, text) to authenticated;
grant execute on function public.end_party(uuid) to authenticated;
grant execute on function public.live_parties() to anon, authenticated;

-- Search results for Watch Party, kept a day (written by the party-search
-- Edge Function only), and who searched when (for a gentle hourly limit).
create table public.search_cache (
  kind text not null,
  q text not null,
  results jsonb not null default '[]',
  fetched_at timestamptz not null default now(),
  primary key (kind, q)
);
create table public.search_requests (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  at timestamptz not null default now()
);
create index search_requests_user_at on public.search_requests (user_id, at desc);
alter table public.search_cache enable row level security;
alter table public.search_requests enable row level security;
revoke all on public.search_cache, public.search_requests from anon, authenticated;

alter publication supabase_realtime add table public.parties, public.party_members, public.party_items;
alter table public.party_members replica identity full;
alter table public.party_items replica identity full;
