-- Voting to skip doesn't count whoever picked what's playing: their vote
-- doesn't count, and they aren't counted in how many votes it takes.
create or replace function public.party_vote_skip(p_party uuid, p_item uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  p public.parties;
  picker uuid;
  votes uuid[];
  online integer;
  yes integer;
begin
  p := public.party_require_member(p_party);
  if not (public.party_clean_settings(p.settings)->>'vote_skip')::boolean then raise exception 'Voting to skip is off in this party'; end if;
  if p.now_item is null or p.now_item is distinct from p_item then return; end if;
  select added_by into picker from public.party_items where id = p.now_item;
  votes := case when me = any(p.skip_votes) then p.skip_votes else array_append(p.skip_votes, me) end;
  update public.parties set skip_votes = votes where id = p_party;
  update public.party_members set last_seen = now() where party_id = p_party and user_id = me;
  select count(*) into online from public.party_members m
   where m.party_id = p_party and m.last_seen > now() - interval '45 seconds' and m.user_id is distinct from picker;
  select count(*) into yes from public.party_members m
   where m.party_id = p_party and m.user_id = any(votes) and m.last_seen > now() - interval '45 seconds' and m.user_id is distinct from picker;
  if online > 0 and yes >= online / 2 + 1 then perform public.party_pick_next(p_party); end if;
end $$;
