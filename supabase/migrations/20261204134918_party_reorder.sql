-- Put queued picks in a new order. In a take-turns party you order your own
-- picks; in a leader-picks party the leader orders the whole queue. The list
-- must be exactly what's queued for you right now (else: try again).
create or replace function public.party_reorder(p_party uuid, p_items uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  pa public.parties;
  ids uuid[];
  seqs bigint[];
begin
  pa := public.party_require_member(p_party);
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  select coalesce(array_agg(i.id order by i.seq), '{}'), coalesce(array_agg(i.seq order by i.seq), '{}') into ids, seqs
    from public.party_items i
   where i.party_id = p_party and i.played_at is null
     and (i.added_by = me or (pa.mode = 'leader' and pa.host_id = me));
  if p_items is null or cardinality(p_items) <> cardinality(ids) or not (p_items <@ ids and ids <@ p_items) then
    raise exception 'The queue just changed. Try again.';
  end if;
  for k in 1 .. cardinality(p_items) loop
    update public.party_items i set seq = seqs[k] where i.id = p_items[k] and i.seq is distinct from seqs[k];
  end loop;
end $$;
revoke all on function public.party_reorder(uuid, uuid[]) from public, anon;
grant execute on function public.party_reorder(uuid, uuid[]) to authenticated;
