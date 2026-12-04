-- Songs start sooner (0.8 s head start instead of 2 s), and only the person
-- who picked what's playing can move its playhead (the party leader can if
-- the picker has left the party). Play / pause / skip keep their own rule.

create or replace function public.party_can_seek(p public.parties, who uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.party_items i
     where i.id = p.now_item
       and (i.added_by = who
            or (p.host_id = who and not exists (
                  select 1 from public.party_members m where m.party_id = p.id and m.user_id = i.added_by)))
  )
$$;
revoke all on function public.party_can_seek(public.parties, uuid) from public, anon, authenticated;

create or replace function public.party_control(p_party uuid, p_action text, p_pos real)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  p public.parties;
  pos double precision;
begin
  p := public.party_require_member(p_party);
  if p.now_item is null then return; end if;
  if p_action = 'seek' then
    if not public.party_can_seek(p, me) then raise exception 'Only the person who picked this can move the playhead'; end if;
  elsif not public.party_can_control(p, me) then
    raise exception 'Only the party leader or whoever picked this can control it';
  end if;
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

create or replace function public.party_pick_next(p_party uuid)
returns void language plpgsql security definer set search_path = '' as $$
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
  -- A short head start so every player can load before it begins.
  update public.parties
     set now_item = nid, turn_user = nby, turn_at = coalesce(njoined, now()),
         started_at = now() + interval '0.8 seconds', paused_at = null, skip_votes = '{}'
   where id = p_party;
end $$;
