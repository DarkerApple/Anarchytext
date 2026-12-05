-- Wander is now a Wikipedia race: everyone in the room goes from one
-- article to another together, in as few clicks as they can. People take
-- turns, one click each (then the next person's up); every click counts.
-- The articles themselves are read straight from Wikipedia by each browser.
alter table public.surf_rooms
  add column wiki text not null default 'en' check (wiki ~ '^[a-z]{2,3}$'),
  add column click_secs integer not null default 60 check (click_secs in (30, 60, 90, 120)),
  add column start_title text check (start_title is null or char_length(start_title) <= 255),
  add column goal_title text check (goal_title is null or char_length(goal_title) <= 255),
  add column clicks integer not null default 0,
  add column race_at timestamptz,
  add column won_at timestamptz,
  add column best integer;

-- An article's address, and whether two titles are the same article.
create or replace function public.wiki_url(p_wiki text, p_title text)
returns text language sql immutable set search_path = '' as $$
  select 'https://' || p_wiki || '.wikipedia.org/wiki/' || replace(btrim(p_title), ' ', '_')
$$;
create or replace function public.wiki_same(a text, b text)
returns boolean language sql immutable set search_path = '' as $$
  select lower(replace(btrim(coalesce(a, '')), '_', ' ')) = lower(replace(btrim(coalesce(b, '')), '_', ' '))
$$;

-- Turns are one click long now.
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
    if exists (select 1 from public.surf_members sm where sm.room_id = p_room and sm.user_id = r.driver_id) then nxt := r.driver_id;
    else select sm.user_id into nxt from public.surf_members sm where sm.room_id = p_room order by sm.joined_at, sm.user_id limit 1;
    end if;
  end if;
  update public.surf_rooms set driver_id = nxt, turn_ends_at = case when nxt is null then null else now() + make_interval(secs => r.click_secs) end
   where id = p_room;
end $$;

create or replace function public.create_wander(p_name text, p_click_secs integer, p_listed boolean, p_wiki text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  nm text := left(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), 60);
  secs integer := coalesce(p_click_secs, 60);
  w text := coalesce(p_wiki, 'en');
  rid uuid;
  x record;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if nm = '' then raise exception 'Give the room a name'; end if;
  if secs not in (30, 60, 90, 120) then raise exception 'Pick how long each turn lasts'; end if;
  if w not in ('en', 'ko', 'ja', 'zh', 'es', 'fr', 'de', 'pt', 'ru', 'id', 'vi') then raise exception 'Pick a Wikipedia'; end if;
  if (select count(*) from public.surf_rooms where host_id = me and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'You’ve opened a lot of rooms. Try again in a bit.';
  end if;
  for x in select sm.room_id from public.surf_members sm where sm.user_id = me loop
    perform public.surf_drop_member(x.room_id, me);
  end loop;
  insert into public.surf_rooms (name, host_id, driver_id, click_secs, turn_ends_at, listed, wiki)
  values (nm, me, me, secs, now() + make_interval(secs => secs), coalesce(p_listed, true), w) returning id into rid;
  insert into public.surf_members (room_id, user_id) values (rid, me);
  return rid;
end $$;

-- A new race. Anyone can start one when none is on (or the last one is
-- done); in the middle of a race, only the host can start over.
create or replace function public.wander_race(p_room uuid, p_start text, p_goal text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  r public.surf_rooms;
  s text := left(btrim(coalesce(p_start, '')), 255);
  g text := left(btrim(coalesce(p_goal, '')), 255);
begin
  r := public.surf_require_member(p_room);
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if r.race_at is not null and r.won_at is null and r.clicks > 0 and r.host_id is distinct from me then
    raise exception 'Only the host can start over in the middle of a race';
  end if;
  if s = '' or g = '' then raise exception 'Pick a start and a goal'; end if;
  if public.wiki_same(s, g) then raise exception 'Pick two different articles'; end if;
  if (select count(*) from public.surf_visits v where v.room_id = p_room and v.at > now() - interval '1 minute') >= 40 then
    raise exception 'Slow down a little';
  end if;
  update public.surf_rooms
     set start_title = s, goal_title = g, clicks = 0, race_at = now(), won_at = null,
         page_url = public.wiki_url(r.wiki, s), page_title = s, page_at = now(), page_by = me,
         turn_ends_at = now() + make_interval(secs => r.click_secs)
   where id = p_room;
  insert into public.surf_visits (room_id, user_id, url, title) values (p_room, me, public.wiki_url(r.wiki, s), s);
  delete from public.surf_visits v where v.room_id = p_room and v.id not in (select v2.id from public.surf_visits v2 where v2.room_id = p_room order by v2.at desc limit 200);
  update public.surf_members sm set last_seen = now() where sm.room_id = p_room and sm.user_id = me;
end $$;

-- Your click: the room moves to that article, it counts, and the next
-- person is up (unless that was the goal).
create or replace function public.wander_click(p_room uuid, p_title text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  r public.surf_rooms;
  ti text := left(btrim(coalesce(p_title, '')), 255);
  n integer;
  won boolean;
begin
  r := public.surf_require_member(p_room);
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if r.race_at is null then raise exception 'Start a race first'; end if;
  if r.won_at is not null then raise exception 'You already got there. Start a new race.'; end if;
  if r.driver_id is distinct from me then raise exception 'It’s not your turn'; end if;
  if r.turn_ends_at is not null and now() > r.turn_ends_at + interval '3 seconds' then raise exception 'Your turn is over'; end if;
  if ti = '' then raise exception 'That isn’t an article'; end if;
  if (select count(*) from public.surf_visits v where v.room_id = p_room and v.at > now() - interval '1 minute') >= 40 then
    raise exception 'Slow down a little';
  end if;
  n := r.clicks + 1;
  won := public.wiki_same(ti, r.goal_title);
  update public.surf_rooms
     set clicks = n, page_url = public.wiki_url(r.wiki, ti), page_title = ti, page_at = now(), page_by = me,
         won_at = case when won then now() else null end,
         best = case when won then least(coalesce(best, n), n) else best end
   where id = p_room;
  insert into public.surf_visits (room_id, user_id, url, title) values (p_room, me, public.wiki_url(r.wiki, ti), ti);
  delete from public.surf_visits v where v.room_id = p_room and v.id not in (select v2.id from public.surf_visits v2 where v2.room_id = p_room order by v2.at desc limit 200);
  update public.surf_members sm set last_seen = now() where sm.room_id = p_room and sm.user_id = me;
  if not won then perform public.surf_next_driver(p_room); end if;
  return n;
end $$;

-- Pages open only by clicking links in the article now.
create or replace function public.surf_go(p_room uuid, p_url text, p_title text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'Click a link in the article to move';
end $$;

-- Room settings: the name, how long each click turn lasts, and listing.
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
  if p_turn_secs not in (30, 60, 90, 120) then raise exception 'Pick how long each turn lasts'; end if;
  update public.surf_rooms set name = nm, click_secs = p_turn_secs, listed = coalesce(p_listed, listed) where id = p_room;
end $$;

create or replace function public.live_wanders()
returns table(id uuid, name text, host_id uuid, driver_id uuid, created_at timestamptz, online integer, members integer,
  wiki text, start_title text, goal_title text, page_title text, clicks integer, won_at timestamptz, click_secs integer)
language sql stable set search_path = '' as $$
  select r.id, r.name, r.host_id, r.driver_id, r.created_at,
         (select count(*)::int from public.surf_members sm where sm.room_id = r.id and sm.last_seen > now() - interval '45 seconds'),
         (select count(*)::int from public.surf_members sm where sm.room_id = r.id),
         r.wiki, r.start_title, r.goal_title, r.page_title, r.clicks, r.won_at, r.click_secs
    from public.surf_rooms r
   where r.ended_at is null and r.listed
     and exists (select 1 from public.surf_members sm where sm.room_id = r.id and sm.last_seen > now() - interval '2 minutes')
   order by 6 desc, r.created_at desc
   limit 100
$$;

revoke all on function public.create_wander(text, integer, boolean, text), public.wander_race(uuid, text, text), public.wander_click(uuid, text) from public, anon;
grant execute on function public.create_wander(text, integer, boolean, text), public.wander_race(uuid, text, text), public.wander_click(uuid, text) to authenticated;
grant execute on function public.live_wanders() to anon, authenticated;
